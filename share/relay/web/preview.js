// A read-only sheet above the canvas until the first full frame. Even the worker's result is untrusted: create only
// text and divs, with a closed vocabulary of layout, colours and measurements. No HTML, arbitrary CSS or URLs.
const flags = {
  flex: { display: 'flex' }, flex_col: { flexDirection: 'column' }, flex_wrap: { flexWrap: 'wrap' },
  flex_none: { flex: 'none' }, flex_1: { flex: '1' }, items_center: { alignItems: 'center' }, items_end: { alignItems: 'end' },
  justify_center: { justifyContent: 'center' }, justify_between: { justifyContent: 'space-between' },
  w_full: { width: '100%' }, min_w_0: { minWidth: '0' }, mx_auto: { marginInline: 'auto' },
  relative: { position: 'relative' }, absolute: { position: 'absolute' }, top_0: { top: '0' }, left_0: { left: '0' },
  overflow_hidden: { overflow: 'hidden' }, invisible: { visibility: 'hidden' }, hidden: { display: 'none' },
  truncate: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, font_semibold: { fontWeight: '600' },
  line_through: { textDecoration: 'line-through' }, border_dashed: { borderStyle: 'dashed' },
};
const px = {
  w: 'width', h: 'height', max_w: 'maxWidth', min_w: 'minWidth', min_h: 'minHeight', gap: 'gap', text_size: 'fontSize',
  p: 'padding', px: 'paddingInline', py: 'paddingBlock', pt: 'paddingTop', pb: 'paddingBottom', top: 'top', left: 'left',
  rounded: 'borderRadius', border: 'borderWidth',
};
const colours = { text_color: 'color', bg: 'backgroundColor', border_color: 'borderColor' };

function sheet(text) {
  let count = 0;
  function box(node, depth) {
    if (++count > 3000 || depth > 64) throw new Error('Large preview');
    if (typeof node === 'string' || typeof node === 'number') return document.createTextNode(String(node));
    const el = document.createElement('div');
    const style = el.style;
    for (const [k,v] of node.layout) {
      if (typeof k !== 'string') continue;
      if (Object.hasOwn(flags, k)) Object.assign(style, flags[k]);
      if (Object.hasOwn(colours, k) && typeof v === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) style[colours[k]] = v;
      if (k === 'glyph' && v === 'icons/check.svg') el.className = 'checked';
      if (k === 'glyph' && v === 'icons/plus.svg') el.className = 'plus';
      if (!Number.isFinite(v) || Math.abs(v) > 4096) continue;
      if (Object.hasOwn(px, k)) style[px[k]] = `${v}px`;
      if (k === 'size') style.width = style.height = `${v}px`;
      if (k === 'opacity') style.opacity = String(v);
      if (k === 'font_weight') style.fontWeight = String(v);
    }
    for (const child of node.children) el.append(box(child, depth + 1));
    return el;
  }
  return box(JSON.parse(text), 0);
}

/** A miss must never hold up the renderer. The worker gets no reference to the page or its key. */
export function preview(snapshot, interpreter, painted) {
  let worker, timer, stopped = false;
  const layer = document.createElement('div');
  layer.id = 'preview';
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    worker?.terminate();
  };
  const remove = () => { stop(); layer.remove(); };
  try {
    worker = new Worker(new URL('./preview-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = stop;
    worker.onmessage = ({ data }) => {
      if (stopped || !data) return stop();
      stop();
      try {
        const body = sheet(data);
        if (!body.textContent.trim()) return;
        body.inert = true;
        const label = document.createElement('span');
        label.textContent = 'Preview · Opening…';
        layer.append(body, label);
        document.body.append(layer);
        requestAnimationFrame(() => requestAnimationFrame(() => { if (layer.isConnected) painted(); }));
      } catch {} // Unknown layout: wait for the real frame.
    };
    timer = setTimeout(stop, 3000);
    void interpreter.then(r => r.arrayBuffer()).then(wasmBinary => {
      if (stopped) return;
      worker.postMessage({ ...snapshot(), wasmBinary, size: { width: innerWidth, height: innerHeight }, dark: matchMedia('(prefers-color-scheme: dark)').matches }, [wasmBinary]);
    }).catch(stop);
  } catch { stop(); }
  return remove;
}
