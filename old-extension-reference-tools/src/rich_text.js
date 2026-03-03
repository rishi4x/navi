// Rich text helpers for contentEditable editors (e.g., ProseMirror, WhatsApp)
// Exposes a stable global API: self.NAH_RichText

function setCaretToEnd(el) {
  try {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {}
}

function selectAllIn(el) {
  try {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {}
}

function insertTextInContentEditable(el, text, replace) {
  try { el.focus?.({ preventScroll: true }); } catch {}
  if (replace) selectAllIn(el); else setCaretToEnd(el);

  let changed = false;
  try {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      setCaretToEnd(el);
    }
    const sel = window.getSelection();
    let range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;

    if (replace) {
      while (el.firstChild) el.removeChild(el.firstChild);
      const p = document.createElement('p');
      const existingP = el.querySelector && el.querySelector('p');
      if (existingP && existingP.getAttribute) {
        p.setAttribute('class', existingP.getAttribute('class') || '');
      }
      const tn = document.createTextNode(text);
      p.appendChild(tn);
      el.appendChild(p);
      range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
      changed = true;
    } else {
      if (range && range.startContainer && range.startContainer.nodeType === Node.ELEMENT_NODE) {
        const sc = range.startContainer;
        const br = sc.querySelector && sc.querySelector('br');
        if (br && sc.childNodes.length === 1) {
          try { br.parentNode.removeChild(br); } catch {}
        }
      }
      const node = document.createTextNode(text);
      if (range) {
        range.deleteContents();
        range.insertNode(node);
        range.setStartAfter(node);
        range.setEndAfter(node);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(range);
        changed = true;
      } else {
        el.textContent = String(el.textContent || '') + text;
        changed = true;
      }
    }
  } catch {}

  try { el.dispatchEvent(new InputEvent('input', { data: text, inputType: 'insertText', bubbles: true })); } catch {}
  return changed;
}

// eslint-disable-next-line no-undef
self.NAH_RichText = {
  setCaretToEnd,
  selectAllIn,
  insertTextInContentEditable,
};


