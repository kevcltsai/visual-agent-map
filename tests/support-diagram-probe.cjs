// In-page contrast probe for diagrams: every text, line and mark of the svg inside `[data-diagram="<name>"]`, measured over what lies beneath it.
const PROBE = `(() => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const parse = s => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const opChain = (el, stop) => { let a = 1; for (let n = el; n && n !== stop.parentNode; n = n.parentNode) if (n.nodeType === 1) a *= Number(getComputedStyle(n).opacity); return a; };
  const off = document.createElement('canvas'); off.width = off.height = 1; const oc = off.getContext('2d', { willReadFrequently: true });
  const cv2 = document.createElement('canvas'); cv2.width = cv2.height = 1; const c2 = cv2.getContext('2d', { willReadFrequently: true });
  // layers are painted inside the svg (and filtered with it), then drawn over the page colour
  const render = (page, layers, filter) => { oc.clearRect(0, 0, 1, 1); for (const [c, a] of layers) { oc.fillStyle = 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; oc.fillRect(0, 0, 1, 1); }
    c2.filter = 'none'; c2.fillStyle = 'rgb(' + page[0] + ',' + page[1] + ',' + page[2] + ')'; c2.fillRect(0, 0, 1, 1); c2.filter = filter; c2.drawImage(off, 0, 0); c2.filter = 'none'; const d = c2.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
  const SHAPES = 'rect,path,polygon,circle,ellipse';
  const info = name => {
    const host = document.querySelector('[data-diagram="' + name + '"]'), svg = host.querySelector('svg');
    const plate = parse(getComputedStyle(svg).backgroundColor); // a diagram may lie on its own light plate
    const page = (plate[3] === 1 ? plate : parse(getComputedStyle(document.body).getPropertyValue('--background-primary'))).slice(0, 3);
    let filter = 'none'; for (let n = svg; n && n !== host.parentElement; n = n.parentElement) { const f = getComputedStyle(n).filter; if (f !== 'none') filter = f; }
    return { host, svg, page, filter, shapes: [...svg.querySelectorAll(SHAPES)].filter(s => s.isPointInFill && !s.closest('defs,marker,clipPath,mask')) };
  };
  // filled shapes (in paint order) under a client point, as [rgb, alpha] layers
  const under = (d, px, py, skip) => {
    const layers = [];
    for (const s of d.shapes) {
      if (skip(s)) continue;
      const scs = getComputedStyle(s); if (scs.fill === 'none' || scs.display === 'none' || scs.visibility === 'hidden') continue;
      const m = s.getScreenCTM(); if (!m) continue;
      let hit = false; try { hit = s.isPointInFill(new DOMPoint(px, py).matrixTransform(m.inverse())); } catch { /* not hittable */ }
      if (!hit) continue;
      const sf = parse(scs.fill), a = sf[3] * Number(scs.fillOpacity) * opChain(s, d.svg);
      if (a > 0.01) layers.push([sf, a]);
    }
    return layers;
  };
  const texts = name => {
    const d = info(name), rows = [];
    for (const el of d.svg.querySelectorAll('text, tspan, foreignObject *')) {
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const isSvg = el instanceof SVGElement;
      const f = parse(isSvg ? cs.fill : cs.color), fa = (isSvg ? Number(cs.fillOpacity) : 1) * f[3] * opChain(el, d.svg);
      const layers = under(d, r.x + r.width / 2, r.y + r.height / 2, s => s.contains(el) || el.contains(s));
      if (!isSvg) for (let n = el; n && n.tagName !== 'foreignObject'; n = n.parentElement) { const b = parse(getComputedStyle(n).backgroundColor); if (b[3] > 0) { layers.push([b, b[3]]); break; } }
      if (isSvg && cs.paintOrder.startsWith('stroke') && cs.stroke !== 'none' && parseFloat(cs.strokeWidth) >= 1) { const h = parse(cs.stroke); layers.push([h, h[3] * Number(cs.strokeOpacity)]); }
      const bg = render(d.page, layers, d.filter), fg = render(d.page, [...layers, [f, fa]], d.filter);
      rows.push({ text: el.textContent.trim().slice(0, 24), cls: (el.getAttribute('class') || '') + ' < ' + (el.parentElement?.getAttribute('class') || ''), ratio: ratio(fg, bg) });
    }
    return rows;
  };
  // unfilled path / line strokes; strokes inside a nested icon svg are measured against the icon tile (a rect) beneath them, not the glyph's own white fills
  const strokes = name => {
    const d = info(name), rows = [];
    for (const s of d.svg.querySelectorAll('path, line, polyline')) {
      if (s.closest('defs,marker,clipPath,mask')) continue;
      const scs = getComputedStyle(s); if (scs.stroke === 'none' || scs.display === 'none' || scs.visibility === 'hidden') continue;
      if (scs.fill !== 'none' && parse(scs.fill)[3] * Number(scs.fillOpacity) > 0.01) continue;
      const r = s.getBoundingClientRect(); if (r.width < 1 && r.height < 1) continue;
      const sc = parse(scs.stroke), a = sc[3] * Number(scs.strokeOpacity) * opChain(s, d.svg);
      const icon = !!s.closest('svg svg');
      const layers = icon ? under(d, r.x + r.width / 2, r.y + r.height / 2, shape => shape.tagName !== 'rect') : [];
      rows.push({ cls: s.getAttribute('class') || (icon ? 'icon-glyph' : s.tagName), ratio: ratio(render(d.page, [...layers, [sc, a]], d.filter), render(d.page, layers, d.filter)), inGrid: !!s.closest('.grid') || (s.getAttribute('class') || '').includes('tick') });
    }
    return rows;
  };
  // filled shapes or stroked borders of the elements matching a selector, against the page
  const marks = (name, selector, kind) => {
    const d = info(name);
    return [...d.svg.querySelectorAll(selector)].map(s => {
      const scs = getComputedStyle(s), c = parse(kind === 'fill' ? scs.fill : scs.stroke), a = c[3] * Number(kind === 'fill' ? scs.fillOpacity : scs.strokeOpacity) * opChain(s, d.svg);
      return { cls: s.getAttribute('class') || s.tagName, ratio: ratio(render(d.page, [[c, a]], d.filter), d.page), color: kind === 'fill' ? scs.fill : scs.stroke, filter: d.filter };
    });
  };
  // hollow marks (cherry, merge centre, reverse cross, highlight centre) against the commit mark beneath them
  const glyphs = (name, selector, kind) => {
    const d = info(name), base = 'circle.commit:not(.commit-merge):not([fill]), rect.commit-highlight-outer';
    return [...d.svg.querySelectorAll(selector)].map(el => {
      const scs = getComputedStyle(el), c = parse(kind === 'fill' ? scs.fill : scs.stroke), r = el.getBoundingClientRect();
      const layers = under(d, r.x + r.width / 2, r.y + r.height / 2, s => s === el || !s.matches(base));
      return { cls: el.getAttribute('class') || el.tagName, ratio: ratio(render(d.page, [...layers, [c, c[3]]], d.filter), render(d.page, layers, d.filter)) };
    });
  };
  const computed = (name, selector, prop) => (selector === 'svg' ? [info(name).svg] : [...info(name).svg.querySelectorAll(selector)]).map(s => ({ cls: s.getAttribute('class') || s.tagName, value: getComputedStyle(s)[prop] }));
  return { texts, strokes, marks, glyphs, computed };
})()`;

module.exports = { PROBE };
