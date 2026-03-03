// DOM filtering helpers injected into the page context
// Keep the output compact but useful for LLM consumption.

// ---------------------- In-memory element registry ----------------------
// Persist on the isolated world global so it survives multiple calls.
// eslint-disable-next-line no-undef
const NAH_REG = self.NAH_REG || (self.NAH_REG = {
  elementToRef: new WeakMap(),
  refToElement: new Map(),
  counter: 1
});

function registerElement(el) {
  if (!el) return undefined;
  const existing = NAH_REG.elementToRef.get(el);
  if (existing) return existing;
  const elementRef = `nah_${(NAH_REG.counter++).toString(36)}`;
  NAH_REG.elementToRef.set(el, elementRef);
  NAH_REG.refToElement.set(elementRef, el);
  return elementRef;
}

function resolveElement(elementRef) {
  if (!elementRef) return null;
  const el = NAH_REG.refToElement.get(elementRef) || null;
  return el && document.contains(el) ? el : null;
}

function summarizeElement(el) {
  const role = el.getAttribute && el.getAttribute('role');
  const tag = el.tagName ? el.tagName.toLowerCase() : 'unknown';
  const type = el.type || undefined;
  const name = (el.name || el.getAttribute?.('aria-label') || el.getAttribute?.('name') || el.textContent?.trim() || '')?.slice(0, 120);
  const placeholder = el.placeholder || el.getAttribute?.('placeholder') || undefined;
  const id = el.id || undefined;
  const href = (tag === 'a' && el.href) ? el.href : undefined;
  const value = (tag === 'input' || tag === 'textarea') ? (el.value ?? undefined) : undefined;
  const elementRef = registerElement(el);

  return {
    elementRef,
    id,
    name: name || undefined,
    placeholder,
    type: type || tag,
    role: role || undefined,
    href,
    value,
  };
}

function filter_dom(args) {
  const qPlaceholder = (args?.placeholder || '').toLowerCase();
  const qName = (args?.name || '').toLowerCase();
  const qRole = (args?.role || '').toLowerCase();

  // Build a superset of relevant elements
  const selector = [
    'input',
    'textarea',
    'button',
    'a',
    'select',
    '[role]',
    '[name]',
    '[aria-label]',
    '[placeholder]',
    '[aria-placeholder]'
  ].join(', ');
  const elements = Array.from(document.querySelectorAll(selector));

  const filtered = elements.filter(el => {
    // placeholder match (only if query provided)
    const placeholderText = ((el.placeholder || el.getAttribute?.('placeholder') || el.getAttribute?.('aria-placeholder') || '') + '').toLowerCase();
    const matchPlaceholder = qPlaceholder ? placeholderText.includes(qPlaceholder) : true;

    // name match (only if query provided)
    const nameText = ((el.name || el.getAttribute?.('name') || el.getAttribute?.('aria-label') || el.textContent || '') + '').toLowerCase();
    const matchName = qName ? nameText.includes(qName) : true;

    // role/tag match (only if query provided)
    const roleAttr = ((el.getAttribute && el.getAttribute('role')) || '').toLowerCase();
    const tag = (el.tagName || '').toLowerCase();
    const matchRole = qRole ? (roleAttr.includes(qRole) || tag.includes(qRole)) : true;

    return matchPlaceholder && matchName && matchRole;
  });

  return filtered
    .slice(0, 200)
    .map(summarizeElement);
}

function collectInteractives(args) {
  const category = (args && args.category) ? String(args.category).toLowerCase() : undefined;
  const term = (args && args.term) ? String(args.term).toLowerCase() : undefined;
  const skipVisibilityCheck = args && args.skipVisibilityCheck === true;

  const inputSelector = 'input, textarea, [contenteditable="true"], [role="textbox"]';
  const buttonSelector = 'button, [role="button"], a[href], input[type="button"], input[type="submit"]';
  const interactiveSelector = '[tabindex="0"], [tabindex]:not([tabindex="-1"]), [role="listitem"], [role="menuitem"], [role="option"], [role="tab"], [onclick]';

  let elements;
  if (category === 'input') {
    elements = Array.from(document.querySelectorAll(inputSelector));
  } else if (category === 'button') {
    elements = Array.from(document.querySelectorAll(`${buttonSelector}, ${interactiveSelector}`));
  } else {
    elements = Array.from(document.querySelectorAll(`${inputSelector}, ${buttonSelector}, ${interactiveSelector}`));
  }

  let filtered = skipVisibilityCheck ? elements : elements.filter(_isVisible);
  if (term) {
    filtered = filtered.filter((el) => _matchesTerm(el, term));
  }
  return filtered.slice(0, 300).map(summarizeElement);
}

// ---------------------- Element interaction helpers ----------------------

function _ensureInView(el, behavior) {
  try { el.scrollIntoView({ behavior: behavior || 'instant', block: 'center', inline: 'center' }); } catch {}
}

function _dispatchInputLikeEvents(el) {
  try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch {}
  try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch {}
}

function _isStandardClickable(el) {
  const tag = (el.tagName || '').toLowerCase();
  const role = (el.getAttribute && el.getAttribute('role')) || '';
  if (['button', 'a'].includes(tag)) return true;
  if (tag === 'input') {
    const t = (el.type || '').toLowerCase();
    if (['button', 'submit', 'reset', 'image', 'checkbox', 'radio'].includes(t)) return true;
  }
  if (['button', 'link'].includes(role)) return true;
  if (el.hasAttribute && el.hasAttribute('onclick')) return true;
  // Note: tabindex alone doesn't make it "standard clickable" - those need trusted clicks
  return false;
}

// Simple helper to find a reasonable tabbable/interactive descendant
function _findTabbable(root) {
  if (!root) return null;
  if (root.matches?.('[tabindex]:not([tabindex="-1"])')) return root;
  return root.querySelector?.('[tabindex]:not([tabindex="-1"])') || null;
}

function _isVisible(el) {
  try {
    const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    return !!rect && rect.width > 0 && rect.height > 0 && !!(el.offsetParent || (rect.width && rect.height));
  } catch { return false; }
}

function _matchesTerm(el, term) {
  try {
    // Combine textContent and key attributes likely to carry labels
    let text = `${el.textContent || ''} ${(el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '')) || ''}`;
    
    // Add all data attributes
    if (el.getAttribute && el.attributes) {
      for (const attr of el.attributes) {
        if (attr.name.startsWith('data-')) {
          text += ` ${attr.value || ''}`;
        }
      }
    }
    
    return text.toLowerCase().includes(term);
  } catch {
    return false;
  }
}

// Rich text helpers are provided by src/rich_text.js via self.NAH_RichText
const _insertTextInContentEditable = (el, text, replace) => {
  // eslint-disable-next-line no-undef
  return self.NAH_RichText.insertTextInContentEditable(el, text, replace);
};

function clickElement(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  _ensureInView(el, args?.behavior);
  // Try the element or a simple tabbable descendant
  const target = _isStandardClickable(el) ? el : (_findTabbable(el) || el);
  try { target.focus?.({ preventScroll: true }); } catch {}
  try { target.click(); }
  catch (e) {
    // As a minimal fallback, try keyboard activation (Enter), common on focusable divs
    try {
      const evInit = { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true };
      target.dispatchEvent(new KeyboardEvent('keydown', evInit));
      target.dispatchEvent(new KeyboardEvent('keypress', evInit));
      target.dispatchEvent(new KeyboardEvent('keyup', evInit));
    } catch {}
  }
  return { ok: true, element: summarizeElement(el) };
}

function scrollElementIntoView(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  _ensureInView(el, args?.behavior);
  return { ok: true, element: summarizeElement(el) };
}

function focusElement(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  try { el.focus?.({ preventScroll: true }); } catch (e) { return { error: String(e) }; }
  return { ok: true, element: summarizeElement(el) };
}

function clearElement(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') {
    el.value = '';
    _dispatchInputLikeEvents(el);
  } else if (el.isContentEditable) {
    el.textContent = '';
    _dispatchInputLikeEvents(el);
  } else {
    return { error: 'Element is not editable' };
  }
  return { ok: true, element: summarizeElement(el) };
}

function typeText(args) {
  let el = resolveElement(args?.elementRef);
  // If no element reference provided, use the currently focused element
  if (!el) {
    el = document.activeElement;
    if (!el) return { error: 'No element ref provided and no focused element' };
  }
  const text = String(args?.text ?? '');
  const replace = !!args?.replace;
  _ensureInView(el, args?.behavior);
  try { el.focus?.({ preventScroll: true }); } catch {}

  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea') {
    el.value = replace ? text : String(el.value || '') + text;
    _dispatchInputLikeEvents(el);
  } else if (el.isContentEditable) {
    _insertTextInContentEditable(el, text, replace);
  } else {
    return { error: 'Element is not editable' };
  }
  return { ok: true, element: summarizeElement(el) };
}

function pressKey(args) {
  const el = resolveElement(args?.elementRef);
  const target = el || document.activeElement || document.body;
  if (!target) return { error: 'No target to send key events' };
  const key = args?.key || '';
  const code = args?.code || '';
  const options = {
    key,
    code,
    altKey: !!args?.altKey,
    ctrlKey: !!args?.ctrlKey,
    metaKey: !!args?.metaKey,
    shiftKey: !!args?.shiftKey,
    bubbles: true,
    cancelable: true,
  };
  try { target.dispatchEvent(new KeyboardEvent('keydown', options)); } catch {}
  try { target.dispatchEvent(new KeyboardEvent('keypress', options)); } catch {}
  try { target.dispatchEvent(new KeyboardEvent('keyup', options)); } catch {}
  // Heuristic fallback: emulate Enter default action when sites ignore synthetic events
  try {
    const isEnter = (key && (key === 'Enter' || key === 'NumpadEnter')) || (code && code === 'Enter');
    if (isEnter) {
      const tag = (target.tagName || '').toLowerCase();
      const isEditable = tag === 'input' || tag === 'textarea' || target.isContentEditable;
      if (isEditable) {
        // 1) Prefer form submission semantics
        const form = target.form || target.closest?.('form');
        if (form) {
          // Try requestSubmit for proper submit event dispatch
          try { form.requestSubmit?.(); return { ok: true, element: el ? summarizeElement(el) : undefined }; } catch {}
          // Try clicking an explicit submit control
          try {
            const submit = form.querySelector?.('button[type="submit"], input[type="submit"]');
            if (submit) { submit.click(); return { ok: true, element: el ? summarizeElement(el) : undefined }; }
          } catch {}
          // Fallback to form.submit (note: may bypass handlers)
          try { form.submit?.(); return { ok: true, element: el ? summarizeElement(el) : undefined }; } catch {}
        }
        // 2) Try clicking a likely search/submit button in nearby containers
        try {
          const container = target.closest?.('[role="search"], [id*="search" i], [class*="search" i]') || document;
          const candidates = container.querySelectorAll?.(
            'button[aria-label*="search" i], [role="button"][aria-label*="search" i], button[type="submit"], input[type="submit"], button#search-icon-legacy'
          ) || [];
          for (const btn of candidates) {
            if (!btn) continue;
            const rect = btn.getBoundingClientRect?.();
            if (!rect || rect.width <= 0 || rect.height <= 0) continue;
            try { btn.click(); return { ok: true, element: el ? summarizeElement(el) : undefined }; } catch {}
          }
        } catch {}
      }
    }
  } catch {}
  return { ok: true, element: el ? summarizeElement(el) : undefined };
}

function getElementCenter(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  _ensureInView(el, args?.behavior);
  const rect = el.getBoundingClientRect();
  const x = Math.round(rect.left + rect.width / 2);
  const y = Math.round(rect.top + rect.height / 2);
  return { ok: true, x, y, element: summarizeElement(el) };
}

// Compute element center in top-level page viewport coordinates,
// accounting for iframe nesting by walking frameElement chain.
function getElementCenterAbsolute(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  _ensureInView(el, args?.behavior);
  try {
    let rect = el.getBoundingClientRect();
    let x = rect.left + rect.width / 2;
    let y = rect.top + rect.height / 2;
    // Walk up through parent frames and accumulate offsets
    let w = el.ownerDocument?.defaultView || null;
    // Guard against infinite loops
    let hops = 0;
    while (w && w !== w.parent && w.frameElement && hops < 10) {
      try {
        const fRect = w.frameElement.getBoundingClientRect();
        x += fRect.left;
        y += fRect.top;
        w = w.parent;
      } catch (e) {
        break;
      }
      hops++;
    }
    return { ok: true, x: Math.round(x), y: Math.round(y), element: summarizeElement(el) };
  } catch (e) {
    return { error: String(e) };
  }
}

function isStandardClickableTool(args) {
  const el = resolveElement(args?.elementRef);
  if (!el) return { error: 'Element ref not found' };
  return { ok: true, standard: _isStandardClickable(el) };
}

function runDomTool(tool, args) {
  try {
    // New combined filter
    if (tool === 'filter_dom') return filter_dom(args || {});
    if (tool === 'collectInteractives') return collectInteractives(args || {});
    if (tool === 'clickElement') return clickElement(args);
    if (tool === 'scrollElementIntoView') return scrollElementIntoView(args);
    if (tool === 'focusElement') return focusElement(args);
    if (tool === 'typeText') return typeText(args);
    if (tool === 'pressKey') return pressKey(args);
    if (tool === 'clearElement') return clearElement(args);
    if (tool === 'getElementCenter') return getElementCenter(args);
    if (tool === 'getElementCenterAbsolute') return getElementCenterAbsolute(args);
    if (tool === 'isStandardClickable') return isStandardClickableTool(args);
    return { error: `Unknown tool ${tool}` };
  } catch (e) {
    return { error: String(e && e.stack || e) };
  }
}

// Expose a stable global symbol for the isolated world
// so the service worker can call into it reliably.
// eslint-disable-next-line no-undef
self.NAH_runDomTool = runDomTool;
