// Pixel coordinates of a caret inside a textarea (mirror-div technique).
const PROPS = [
  'boxSizing', 'width', 'height', 'overflowX', 'overflowY', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth',
  'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant',
  'fontWeight', 'fontStretch', 'fontSize', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform', 'textIndent',
  'letterSpacing', 'wordSpacing', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap'
] as const;

export function caretRect(el: HTMLTextAreaElement | HTMLInputElement, pos: number): DOMRect {
  const div = document.createElement('div');
  const cs = getComputedStyle(el);
  const st = div.style as any;
  for (const p of PROPS) st[p] = (cs as any)[p];
  st.position = 'absolute';
  st.visibility = 'hidden';
  st.whiteSpace = el.tagName === 'INPUT' ? 'pre' : 'pre-wrap';
  st.wordWrap = 'break-word';
  st.top = '0';
  st.left = '-9999px';
  div.textContent = el.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = el.value.slice(pos) || '.';
  div.appendChild(span);
  document.body.appendChild(div);
  const r = el.getBoundingClientRect();
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  const x = r.left + span.offsetLeft - el.scrollLeft;
  const y = r.top + span.offsetTop - el.scrollTop;
  document.body.removeChild(div);
  return new DOMRect(x, y, 1, lh);
}

/** Is the caret on the first / last visual line of the textarea? */
export function caretLine(el: HTMLTextAreaElement): { first: boolean; last: boolean } {
  const pos = el.selectionStart;
  const r = caretRect(el, pos);
  const box = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight) || 24;
  const padT = parseFloat(cs.paddingTop), padB = parseFloat(cs.paddingBottom);
  return { first: r.top - box.top - padT < lh * 0.6, last: box.bottom - padB - (r.top + lh) < lh * 0.6 };
}
