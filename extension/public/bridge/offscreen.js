// Offscreen document: keeps a persistent WebSocket and relays messages to SW
const DEFAULT_WS_URL = 'ws://127.0.0.1:8787/extension';
let ws = null;
let wsUrl = DEFAULT_WS_URL;
let reconnectTimer = null;

async function init() {
  console.log('[NAH] Offscreen document initializing...');

  // Wait a bit for service worker to be ready
  await new Promise(resolve => setTimeout(resolve, 1000));

  try {
    // Get WebSocket URL from service worker
    console.log('[NAH] Requesting WS URL from service worker...');
    const response = await chrome.runtime.sendMessage({ type: 'get_ws_url' });
    console.log('[NAH] Received WS URL response:', response);
    if (response && response.wsUrl) {
      wsUrl = response.wsUrl;
    }
  } catch (e) {
    console.log('[NAH] Could not get WS URL from service worker, using default:', e);
  }

  console.log('[NAH] Connecting to:', wsUrl);
  ensureWebSocket();
}

function ensureWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  try {
    ws = new WebSocket(wsUrl);
  } catch (e) {
    scheduleReconnect();
    return;
  }

  ws.addEventListener('open', () => {
    console.log('[NAH] WebSocket connected!');
    postToServiceWorker({ type: 'ws_status', ready: true });
    send({ type: 'hello', from: 'extension', version: '0.1.0' });
  });
  ws.addEventListener('close', () => {
    console.log('[NAH] WebSocket closed, reconnecting...');
    postToServiceWorker({ type: 'ws_status', ready: false });
    scheduleReconnect();
  });
  ws.addEventListener('error', (e) => {
    console.log('[NAH] WebSocket error:', e);
    postToServiceWorker({ type: 'ws_status', ready: false });
    scheduleReconnect();
  });
  ws.addEventListener('message', (evt) => {
    let msg;
    try { msg = JSON.parse(evt.data); } catch { return; }
    // Forward RPC requests from external controller to the service worker
    postToServiceWorker({ type: 'rpc_incoming', payload: msg });
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    ensureWebSocket();
  }, 1500);
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
  }
}

function postToServiceWorker(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

chrome.runtime.onMessage.addListener((msg) => {
  // Messages from the service worker to be sent out over WebSocket
  if (msg && msg.type === 'rpc_outgoing') {
    send(msg.payload);
  }
  // Forward general events to the external controller
  if (msg && msg.type === 'event') {
    send(msg);
  }
  if (msg && msg.type === 'control' && msg.action === 'update_ws_url') {
    const newUrl = msg.url;
    if (newUrl && newUrl !== wsUrl) {
      console.log('[NAH] Updating WebSocket URL to:', newUrl);
      wsUrl = newUrl;
      try { ws?.close(); } catch {}
      ensureWebSocket();
    }
  }
});

init();

