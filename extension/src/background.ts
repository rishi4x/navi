// @ts-nocheck
// Background service worker: RPC router + tab tooling, with offscreen WS bridge

const DEFAULT_WS_URL = 'ws://127.0.0.1:8787/extension';

chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
  console.error('Unable to configure side panel behavior.', error);
});

// Ensure the offscreen document exists to host the persistent WebSocket.
async function ensureOffscreenDocument() {
  try {
    if (!chrome.offscreen) {
      console.log('[NAH] Offscreen API not available');
      return; // older browsers
    }
    if (chrome.offscreen.hasDocument) {
      const has = await chrome.offscreen.hasDocument();
      if (has) {
        console.log('[NAH] Offscreen document already exists');
        return;
      }
    }
    console.log('[NAH] Creating offscreen document...');
    await chrome.offscreen.createDocument({
      url: chrome.runtime.getURL('bridge/offscreen.html'),
      reasons: ['IFRAME_SCRIPTING'],
      justification: 'Maintain persistent WebSocket bridge for external controller',
    });
    console.log('[NAH] Offscreen document created');
  } catch (e) {
    console.log('[NAH] Error creating offscreen document:', e);
    // ignore if already exists or not supported
  }
}

// Proactively register persistent content scripts so our DOM tools
// are available in all frames as early as possible.
async function registerPersistentDomTools() {
  try {
    if (!chrome.scripting?.registerContentScripts) return;
    await chrome.scripting.registerContentScripts([{
      id: 'nah_dom_tools',
      js: ['bridge/rich_text.js', 'bridge/dom_tools.js'],
      matches: ['<all_urls>'],
      allFrames: true,
      runAt: 'document_start',
      world: 'ISOLATED',
      // Helps match about:blank/srcdoc frames by inheriting parent's origin
      matchOriginAsFallback: true,
    }]);
    console.log('[NAH] Registered persistent DOM tools content scripts');
  } catch (e) {
    console.log('[NAH] Failed to register content scripts:', e);
  }
}

async function ensureDefaultWsUrl() {
  try {
    const { wsUrl } = await chrome.storage.local.get(['wsUrl']);
    if (!wsUrl) {
      await chrome.storage.local.set({ wsUrl: DEFAULT_WS_URL });
    }
  } catch (e) {
    console.log('[NAH] Failed to ensure default WS URL:', e);
  }
}

async function listTabs() {
  const tabs = await chrome.tabs.query({});
  return tabs.map(t => ({ id: t.id, title: t.title, url: t.url, active: t.active, windowId: t.windowId }));
}

async function openUrl(url) {
  const tab = await chrome.tabs.create({ url });
  return { id: tab.id, title: tab.title, url: tab.url };
}

async function focusTabById(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab) return { error: `Tab not found: ${tabId}` };
    const windowId = tab.windowId;
    try {
      // First, try focusing without altering state to avoid un-maximizing.
      await chrome.windows.update(windowId, { focused: true });
      // If the window is minimized, restore it in a user-friendly way.
      try {
        const winInfo = await chrome.windows.get(windowId);
        if (winInfo && winInfo.state === 'minimized') {
          // Prefer maximizing rather than forcing to 'normal' (which can shrink windows).
          try {
            await chrome.windows.update(windowId, { state: 'maximized', focused: true });
          } catch (e1) {
            // Fallback to normal if maximize is not permitted.
            try { await chrome.windows.update(windowId, { state: 'normal', focused: true }); } catch {}
          }
        }
      } catch {}
    } catch (e) {
      // As a last resort, try focusing with a state change.
      try { await chrome.windows.update(windowId, { focused: true }); } catch {}
    }
    try {
      await chrome.tabs.update(tabId, { active: true });
    } catch (e) {
      return { error: `Failed to activate tab ${tabId}: ${e?.message || e}` };
    }
    return { ok: true };
  } catch (e) {
    return { error: `Failed to focus tab ${tabId}: ${e?.message || e}` };
  }
}

function postEvent(name, payload) {
  try {
    chrome.runtime.sendMessage({ type: 'event', name, payload }).catch(() => {});
  } catch {}
}

async function detectActiveTabChange(sourceTabId) {
  try {
    const source = await chrome.tabs.get(sourceTabId);
    const windowId = source.windowId;
    // Small fixed wait to allow activation to settle
    // await new Promise(r => setTimeout(r, 50));
    const [active] = await chrome.tabs.query({ active: true, windowId });
    if (active && active.id !== sourceTabId) {
      return {
        changed: true,
        tab: { id: active.id, title: active.title, url: active.url, windowId: active.windowId }
      };
    }
  } catch {}
  return { changed: false };
}

async function ensureDomToolsInjected(tabId) {
  // Inject into the main frame and all child frames so discovery
  // can see elements that live inside iframes (e.g., account pickers).
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    world: 'ISOLATED',
    files: ['bridge/rich_text.js', 'bridge/dom_tools.js']
  });
}

async function runDomInTab(tabId, tool, args, options = {}) {
  const { frameId, allFrames } = options || {};
  await ensureDomToolsInjected(tabId);

  // Helper to execute the tool in the given target
  async function exec(target) {
    return await chrome.scripting.executeScript({
      target,
      world: 'ISOLATED',
      func: (tool, args) => {
        try {
          // If the tools weren't injected for some reason, surface a clear error
          if (typeof self.NAH_runDomTool !== 'function') {
            return { error: 'NAH_runDomTool missing' };
          }
          return self.NAH_runDomTool(tool, args);
        } catch (e) {
          return { error: String(e && e.stack || e) };
        }
      },
      args: [tool, args]
    });
  }

  const baseTarget = { tabId };
  if (frameId != null) baseTarget.frameIds = [frameId];
  if (allFrames) baseTarget.allFrames = true;

  let results = await exec(baseTarget);

  // Detect missing tool errors and try a targeted re-injection for those frames
  const missingMsg = 'NAH_runDomTool missing';
  const missingFrames = [];
  for (const r of results || []) {
    const err = r?.result?.error;
    if (err && (String(err).includes(missingMsg) || String(err).includes('self.NAH_runDomTool is not a function'))) {
      if (typeof r.frameId === 'number') missingFrames.push(r.frameId);
      // If we targeted a single frame without frameId (top frame), push undefined marker
      if (!allFrames && frameId == null && typeof r.frameId !== 'number') missingFrames.push(undefined);
    }
  }

  if (missingFrames.length > 0) {
    try {
      const reinjectTarget = { tabId };
      // If allFrames was set, reinject only into failing frames; otherwise, use specific frame or top frame
      if (allFrames) {
        const fids = missingFrames.filter(fid => typeof fid === 'number');
        if (fids.length > 0) reinjectTarget.frameIds = fids;
        else reinjectTarget.allFrames = true; // fallback
      } else if (frameId != null) {
        reinjectTarget.frameIds = [frameId];
      }
      await chrome.scripting.executeScript({
        target: reinjectTarget,
        world: 'ISOLATED',
        files: ['bridge/rich_text.js', 'bridge/dom_tools.js']
      });
      // Re-run for the reinjected frames only to refresh their results
      if (allFrames) {
        const rerunTarget = { tabId };
        const fids = missingFrames.filter(fid => typeof fid === 'number');
        if (fids.length > 0) rerunTarget.frameIds = fids; else rerunTarget.allFrames = true;
        const rerun = await exec(rerunTarget);
        // Merge rerun results back into the original results by frameId
        const byFrame = new Map();
        for (const r of rerun || []) byFrame.set(r.frameId, r);
        results = (results || []).map(r => (byFrame.has(r.frameId) ? byFrame.get(r.frameId) : r));
      } else {
        // Single frame or top frame
        results = await exec(baseTarget);
      }
    } catch (e) {
      // If reinjection failed, proceed with the original results
      console.log('[NAH] Reinjection failed:', e);
    }
  }

  // If we targeted a single frame, return its result directly for backward compatibility
  if (!allFrames) {
    const first = results && results[0];
    return first ? first.result : undefined;
  }

  // When running across all frames, flatten results and annotate with frameId
  const merged = [];
  for (const r of results || []) {
    const res = r?.result;
    const fid = r?.frameId;
    if (Array.isArray(res)) {
      for (const item of res) {
        if (item && typeof item === 'object') merged.push({ ...item, frameId: fid });
      }
    } else if (res && typeof res === 'object') {
      merged.push({ ...res, frameId: fid });
    } else {
      merged.push(res);
    }
  }
  return merged;
}

async function trustedClickAt(tabId, x, y) {
  // Attach to tab with chrome.debugger and send CDP input events
  const target = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (e) {
    return { error: `debugger.attach failed: ${e?.message || e}` };
  }
  try {
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers: 0, buttons: 0 });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  } catch (e) {
    try { await chrome.debugger.detach(target); } catch {}
    return { error: `dispatchMouseEvent failed: ${e?.message || e}` };
  }
  try { await chrome.debugger.detach(target); } catch {}
  return { ok: true };
}



async function handleRpc(msg) {
  const { request_id, method, params } = msg || {};
  const reqId = request_id;
  console.log('[NAH] handleRpc called with:', { request_id: reqId, method, params });
  try {
    if (method === 'ping') return { request_id: reqId, result: 'pong' };
    if (method === 'set_ws_url') {
      const url = params?.url;
      if (url) {
        await chrome.storage.local.set({ wsUrl: url });
        console.log('[NAH] Updated WS URL to:', url);
        // Tell offscreen to update WS URL immediately
        chrome.runtime.sendMessage({ type: 'control', action: 'update_ws_url', url, from: 'service_worker' }).catch((e) => {
          console.log('[NAH] Failed to notify offscreen:', e);
        });
      }
      return { request_id: reqId, result: { wsUrl: url } };
    }
    if (method === 'list_tabs') {
      const tabs = await listTabs();
      return { request_id: reqId, result: tabs };
    }
    if (method === 'open_url') {
      const out = await openUrl(params?.url);
      return { request_id: reqId, result: out };
    }
    if (method === 'focus_tab') {
      const { tabId } = params || {};
      const out = await focusTabById(tabId);
      return { request_id: reqId, result: out };
    }
    if (method === 'filter_dom') {
      const { tabId, placeholder, name, role } = params || {};
      const out = await runDomInTab(tabId, 'filter_dom', { placeholder, name, role }, { allFrames: true });
      return { request_id: reqId, result: out };
    }
    if (method === 'collect_interactives') {
      const { tabId, category, term, skipVisibilityCheck } = params || {};
      const out = await runDomInTab(tabId, 'collectInteractives', { category, term, skipVisibilityCheck }, { allFrames: true });
      return { request_id: reqId, result: out };
    }
    if (method === 'click_element') {
      const { tabId, elementRef, behavior, frameId } = params || {};
      // Check if element is a standard clickable; if not, prefer trusted click
      const check = await runDomInTab(tabId, 'isStandardClickable', { elementRef }, frameId != null ? { frameId } : undefined);
      if (check && check.ok && check.standard) {
        const out = await runDomInTab(tabId, 'clickElement', { elementRef, behavior }, frameId != null ? { frameId } : undefined);
        // If regular click fails silently, attempt trusted click
        if (!out || out.error) {
          const center = await runDomInTab(tabId, 'getElementCenterAbsolute', { elementRef, behavior }, frameId != null ? { frameId } : undefined);
          if (!center || center.error) return { request_id: reqId, result: out };
          const res = await trustedClickAt(tabId, center.x, center.y);
          const change = await detectActiveTabChange(tabId);
          if (change.changed) return { request_id: reqId, result: { ...res, newActiveTab: change.tab } };
          return { request_id: reqId, result: res };
        }
        const change = await detectActiveTabChange(tabId);
        if (change.changed) return { request_id: reqId, result: { ...out, newActiveTab: change.tab } };
        return { request_id: reqId, result: out };
      } else {
        const center = await runDomInTab(tabId, 'getElementCenterAbsolute', { elementRef, behavior }, frameId != null ? { frameId } : undefined);
        if (!center || center.error) return { request_id: reqId, result: center };
        const res = await trustedClickAt(tabId, center.x, center.y);
        const change = await detectActiveTabChange(tabId);
        if (change.changed) return { request_id: reqId, result: { ...res, newActiveTab: change.tab } };
        return { request_id: reqId, result: res };
      }
    }
    if (method === 'scroll_element_into_view') {
      const { tabId, elementRef, behavior } = params || {};
      const out = await runDomInTab(tabId, 'scrollElementIntoView', { elementRef, behavior });
      return { request_id: reqId, result: out };
    }
    if (method === 'focus_element') {
      const { tabId, elementRef } = params || {};
      const out = await runDomInTab(tabId, 'focusElement', { elementRef });
      return { request_id: reqId, result: out };
    }
    if (method === 'type_text') {
      const { tabId, elementRef, text, replace, behavior, delayMs } = params || {};
      const ms = Number(delayMs) || 0;
      if (ms > 0) { await new Promise(r => setTimeout(r, ms)); }
      const out = await runDomInTab(tabId, 'typeText', { elementRef, text, replace, behavior });
      return { request_id: reqId, result: out };
    }
    if (method === 'press_key') {
      const { tabId, elementRef, key, code, altKey, ctrlKey, metaKey, shiftKey } = params || {};
      const out = await runDomInTab(tabId, 'pressKey', { elementRef, key, code, altKey, ctrlKey, metaKey, shiftKey });
      return { request_id: reqId, result: out };
    }
    if (method === 'clear_element') {
      const { tabId, elementRef } = params || {};
      const out = await runDomInTab(tabId, 'clearElement', { elementRef });
      return { request_id: reqId, result: out };
    }
    if (method === 'trusted_click_element') {
      const { tabId, elementRef, behavior, frameId } = params || {};
      const center = await runDomInTab(tabId, 'getElementCenterAbsolute', { elementRef, behavior }, frameId != null ? { frameId } : undefined);
      if (!center || center.error) return { request_id: reqId, result: center };
      const res = await trustedClickAt(tabId, center.x, center.y);
      const change = await detectActiveTabChange(tabId);
      if (change.changed) return { request_id: reqId, result: { ...res, newActiveTab: change.tab } };
      return { request_id: reqId, result: res };
    }
    return { request_id: reqId, error: `Unknown method ${method}` };
  } catch (e) {
    return { request_id: reqId, error: String(e && e.stack || e) };
  }
}

// Message bridge with offscreen document
chrome.runtime.onMessage.addListener(async (msg, _sender, _sendResponse) => {
  console.log('[NAH] Service worker received message:', msg);
  if (!msg) return;

  if (msg.type === 'get_ws_url') {
    // Return the stored WebSocket URL to the offscreen document
    const { wsUrl } = await chrome.storage.local.get(['wsUrl']);
    return { wsUrl: wsUrl || DEFAULT_WS_URL };
  }

  if (msg.type === 'rpc_incoming') {
    console.log('[NAH] Handling RPC:', msg.payload);
    const response = await handleRpc(msg.payload);
    console.log('[NAH] RPC response:', response);
    // forward back to offscreen for websocket send
    chrome.runtime.sendMessage({ type: 'rpc_outgoing', payload: response }).catch(() => {});
  } else if (msg.type === 'control' && msg.action === 'update_ws_url') {
    const nextUrl = msg.url;
    if (nextUrl) {
      await chrome.storage.local.set({ wsUrl: nextUrl });
      if (msg.from !== 'service_worker') {
        chrome.runtime.sendMessage({ type: 'control', action: 'update_ws_url', url: nextUrl, from: 'service_worker' }).catch(() => {});
      }
    }
  } else if (msg.type === 'ws_status') {
    console.log('[NAH] WebSocket status:', msg.ready ? 'connected' : 'disconnected');
    // ws ready state changes if needed in future
  } else {
    console.log('[NAH] Unknown message type:', msg.type, msg);
  }
});

// Lifecycle: keep offscreen alive and ready
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', () => { ensureDefaultWsUrl(); ensureOffscreenDocument(); registerPersistentDomTools(); });
chrome.runtime.onStartup?.addListener(() => { ensureDefaultWsUrl(); ensureOffscreenDocument(); registerPersistentDomTools(); });
chrome.runtime.onInstalled?.addListener(() => { ensureDefaultWsUrl(); ensureOffscreenDocument(); registerPersistentDomTools(); });
chrome.alarms?.create('offscreen-ensure', { periodInMinutes: 1 });
chrome.alarms?.onAlarm.addListener((a) => { if (a.name === 'offscreen-ensure') ensureOffscreenDocument(); });
chrome.tabs.onActivated.addListener(() => ensureOffscreenDocument());
chrome.tabs.onUpdated.addListener(() => ensureOffscreenDocument());
chrome.action?.onClicked.addListener((tab) => {
  ensureOffscreenDocument();
  const windowId = tab?.windowId;
  if (typeof windowId === 'number') {
    chrome.sidePanel?.open({ windowId }).catch((error) => {
      console.error('Unable to open Navi side panel.', error);
    });
  }
});

// Tab and navigation event streaming to the controller
chrome.tabs.onCreated.addListener((tab) => {
  postEvent('tab_created', { id: tab.id, windowId: tab.windowId, openerTabId: tab.openerTabId, url: tab.url, active: tab.active });
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const payload = { id: tabId, status: changeInfo.status, url: changeInfo.url || tab.url, title: changeInfo.title || tab.title };
  postEvent('tab_updated', payload);
});
chrome.tabs.onActivated.addListener((activeInfo) => {
  postEvent('tab_activated', activeInfo);
});
if (chrome.webNavigation?.onCreatedNavigationTarget) {
  chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
    postEvent('navigation_target_created', details);
  });
}
