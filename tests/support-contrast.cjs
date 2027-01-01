// How well a page can be read in the light and in the dark theme, measured on what the browser really draws: one picture as it is, one
// without the texts, one without the lines. What differs between them is the text or the line, whatever style, theme filter, opacity or
// drawing library made its colour. The owner, 2026-12-28: the arrows of a diagram were black on black in an exported page, because the
// newer Obsidian leaves the colours of a diagram to the page, and only diagrams of an older one had ever been measured, never the page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

/**
 * From the next page on, every letter is a block of its colour: a machine without Chinese letters (CI) draws none, and a thin letter is
 * fainter on one machine than on another. tests/fixtures/color/blocks.ttf holds one block for all letters and a wide one for Chinese.
 */
async function drawBlocks(send) {
  const css = `@font-face{font-family:Blocks;src:url(data:font/ttf;base64,${fs.readFileSync(path.join(__dirname, 'fixtures/color/blocks.ttf')).toString('base64')})} *,*::before,*::after{font-family:Blocks!important}`;
  await send('Page.enable'); await send('Page.setBypassCSP', { enabled: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `new MutationObserver((_, watch) => { if (!document.head) return; watch.disconnect(); const style = document.createElement('style'); style.textContent = ${JSON.stringify(css)}; document.head.append(style); }).observe(document, { childList: true, subtree: true })` });
}

/** The pixels of a PNG as Chrome writes it (8 bits, not interlaced): `at(x, y)` gives [r, g, b]. */
function pixelsOf(png) {
  let at = 8, width = 0, height = 0, channels = 0;
  const parts = [];
  while (at < png.length) {
    const size = png.readUInt32BE(at), name = png.toString('latin1', at + 4, at + 8), data = png.subarray(at + 8, at + 8 + size);
    if (name === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); channels = { 2: 3, 6: 4 }[data[9]]; if (data[8] !== 8 || !channels || data[12]) throw new Error('not a picture Chrome takes'); }
    if (name === 'IDAT') parts.push(data);
    at += size + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(parts)), row = width * channels, out = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    for (let x = 0; x < row; x++) {
      const left = x >= channels ? out[to + x - channels] : 0, up = y ? out[to + x - row] : 0, corner = y && x >= channels ? out[to + x - row - channels] : 0;
      let guess = 0;
      if (filter === 1) guess = left; else if (filter === 2) guess = up; else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); guess = a <= b && a <= c ? left : b <= c ? up : corner; }
      out[to + x] = raw[from + x] + guess;
    }
  }
  return { width, height, at: (x, y) => { const i = y * row + x * channels; return [out[i], out[i + 1], out[i + 2]]; } };
}
const light = ([r, g, b]) => { const part = value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b); };
/** WCAG 2: 1 is the same colour, 21 is black on white. */
const ratioOf = (one, other) => { const a = light(one), b = light(other); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };

/** Runs in the page: what has to be seen, `[{ kind, name, boxes: [[left, top, right, bottom], …], needs }]`. */
function readable() {
  const found = [], clean = text => text.replace(/\s+/g, ' ').trim();
  const solid = element => { const { backgroundColor: color, opacity } = getComputedStyle(element); return opacity === '1' && !/^rgba\(.*, 0(\.\d+)?\)$|transparent/.test(color); };
  const where = element => { const drawn = element.closest('svg.pele'); if (drawn) return `圖解 ${[...drawn.classList].find(one => one.startsWith('pele-')) ?? ''}`; for (let at = element; at && at !== document.body; at = at.parentElement) { const name = [...at.classList].find(one => /^(?:vam|eb)-/.test(one)); if (name) return `.${name}`; } return element.tagName.toLowerCase(); };
  const gone = element => { for (let at = element; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < 0.05) return true; return false; };
  const shown = (element, x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || !element.checkVisibility({ checkVisibilityCSS: true })) return false;
    for (let at = element; at; at = at.parentElement) {
      const { opacity, overflowX, overflowY } = getComputedStyle(at), box = at.getBoundingClientRect();
      if (Number(opacity) < 0.05) return false;
      // Cut off by the frame it scrolls or turns in.
      if (at !== document.body && at !== document.documentElement && ((overflowX !== 'visible' && (x < box.left || x > box.right)) || (overflowY !== 'visible' && (y < box.top || y > box.bottom)))) return false;
    }
    const pile = document.elementsFromPoint(x, y), at = pile.findIndex(one => one === element || element.contains(one));
    if (at < 0) return pile.some(one => one.contains(element)) && !pile.slice(0, pile.findIndex(one => one.contains(element))).some(solid);
    return !pile.slice(0, at).some(above => !element.contains(above) && !above.contains(element) && solid(above));
  };
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = '*{pointer-events:auto!important}';
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), taken = new Set();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const element = node.parentElement, text = clean(node.data);
    // Something switched off may be faint (WCAG says so too).
    if (!/[\p{L}\p{N}]/u.test(text) || taken.has(element) || element.closest('script,style,option,title,desc,:disabled,.is-disabled,[aria-disabled=true]')) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const box = [...range.getClientRects()].find(one => one.width > 2 && one.height > 4);
    if (!box || !shown(element, box.left + box.width / 2, box.top + box.height / 2)) continue;
    taken.add(element);
    const { fontSize, fontWeight } = getComputedStyle(element), scale = element.offsetWidth ? element.getBoundingClientRect().width / element.offsetWidth : 1, size = parseFloat(fontSize) * scale;
    // A very small picture of a card is looked at, not read.
    if (size < 7) continue;
    found.push({ kind: '字', name: `${where(element)}「${text.slice(0, 20)}」`, boxes: [[box.left, box.top, box.right, box.bottom]], needs: size >= 24 || (size >= 18.6 && Number(fontWeight) >= 700) ? 3 : 4.5 });
  }
  for (const line of document.querySelectorAll('svg path, svg line, svg polyline')) {
    const { stroke, strokeWidth, fill, markerEnd, display } = getComputedStyle(line), matrix = line.getScreenCTM(), wide = line.closest('svg').getBoundingClientRect().width;
    if (line.closest('.pele-marker,defs,marker,clipPath,mask,symbol,pattern') || display === 'none' || !matrix || (wide > 8 && wide <= 40)) continue;
    // (An icon is 9 to 40 wide; the lines between the cards hang out of a drawing one pixel wide.)
    // Grid lines and axes only help the eye along.
    if (line.closest('.grid, .domain, .pele-grid') || stroke === 'none' || stroke === 'rgba(0, 0, 0, 0)' || !line.checkVisibility({ checkVisibilityCSS: true }) || gone(line) || !parseFloat(strokeWidth) || fill !== 'none') continue;
    const length = line.getTotalLength?.() ?? 0;
    if (length * matrix.a < 12) continue;
    const point = part => { const at = line.getPointAtLength(length * part).matrixTransform(matrix); return [at.x - 1.5, at.y - 1.5, at.x + 1.5, at.y + 1.5]; };
    const boxes = [0.15, 0.3, 0.45, 0.6, 0.75].map(point).filter(([x, y]) => shown(line.closest('svg'), x + 1.5, y + 1.5));
    if (boxes.length < 3) continue;
    const name = `${where(line)} ${line.getAttribute('class') ?? line.parentElement.getAttribute('class') ?? line.tagName}`.trim();
    found.push({ kind: '線', name, boxes, needs: 3 });
    const [px, py] = point(1 - 6 / length);
    if (markerEnd !== 'none' && shown(line.closest('svg'), px + 1.5, py + 1.5)) { const [x, y] = point(1); found.push({ kind: '箭頭', name, boxes: [[x - 12, y - 12, x + 15, y + 15]], needs: 3 }); }
  }
  // The heads of arrows Obsidian draws itself are shapes of their own.
  for (const head of document.querySelectorAll('svg .pele-marker')) {
    const box = head.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (Math.max(box.width, box.height) >= 3 && shown(head.closest('svg'), x, y)) found.push({ kind: '箭頭', name: `${where(head)} pele-marker`, boxes: [[box.left - 1, box.top - 1, box.right + 1, box.bottom + 1]], needs: 3 });
  }
  // The bars and points of a chart are what it says; the frame round a word is not.
  for (const shape of document.querySelectorAll('svg [class*=fig-bar-], svg .fig-point, svg .fig-interval')) {
    const box = shape.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (box.width >= 3 && box.height >= 3 && shown(shape, x, y)) found.push({ kind: '圖形', name: `${where(shape)} ${shape.getAttribute('class')}`, boxes: [[x - 1, y - 1, x + 1, y + 1]], needs: 3 });
  }
  style.remove();
  return found;
}
// The rim round the letters of a diagram stays: it is what stands behind them.
const HIDE = {
  text: '*,*::placeholder{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important} svg text,svg tspan{fill:transparent!important}',
  lines: 'svg path,svg line,svg polyline{stroke:transparent!important} svg marker *,svg .pele-marker{fill:transparent!important;stroke:transparent!important}',
  // An arrow often ends on another line: only its head goes away.
  heads: 'svg marker *,svg .pele-marker{fill:transparent!important;stroke:transparent!important}',
  shapes: 'svg [class*=fig-bar-],svg .fig-point,svg .fig-interval{fill:transparent!important}'
};

/** What on the page is too faint to read, `[{ kind, name, ratio, needs }]`, and how many things were measured. */
async function tooFaint({ send }, tries = 5) {
  const evaluate = async expression => { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text); return result.value; };
  const still = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';
  const set = css => evaluate(`(async () => { let style = document.getElementById('contrast-off'); if (!style) { style = document.head.appendChild(document.createElement('style')); style.id = 'contrast-off'; } style.textContent = ${JSON.stringify(css)}; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); })()`);
  await set(still);
  await evaluate('document.fonts.ready.then(() => 0)');
  const things = await evaluate(`(${readable})()`), scale = await evaluate('devicePixelRatio');
  const take = async css => { await set(still + css); return pixelsOf(Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  const drawn = await take(''), empty = { 字: await take(HIDE.text), 線: await take(HIDE.lines), 圖形: things.some(({ kind }) => kind === '圖形') ? await take(HIDE.text + HIDE.shapes) : null };
  empty.箭頭 = things.some(({ kind }) => kind === '箭頭') ? await take(HIDE.heads) : null;
  // Something came or went between the pictures: they can not be compared.
  await set(still);
  const same = JSON.stringify(await evaluate(`(${readable})()`)) === JSON.stringify(things);
  await evaluate("document.getElementById('contrast-off').remove()");
  if (!same && tries > 1) { await new Promise(done => setTimeout(done, 500)); return tooFaint({ send }, tries - 1); }
  if (!same) throw new Error('the page does not come to rest, so it can not be measured');
  const measure = ({ kind, boxes }) => {
    // The number written on a bar stands on its middle: the bar is measured without it, or the edge of a letter counts as the bar.
    const full = kind === '圖形' ? empty.字 : drawn;
    const ratios = boxes.map(box => {
      const [left, top, right, bottom] = box.map(value => Math.round(value * scale)); let most = 1;
      for (let y = Math.max(0, top); y < Math.min(drawn.height, bottom); y++) for (let x = Math.max(0, left); x < Math.min(drawn.width, right); x++) most = Math.max(most, ratioOf(full.at(x, y), empty[kind].at(x, y)));
      return most;
    }).sort((a, b) => a - b);
    // Of a line the better places count: it may run under a card.
    return ratios[Math.floor(ratios.length * 0.6)];
  };
  return { count: things.length, kinds: [...new Set(things.map(({ kind }) => kind))], faint: things.map(thing => ({ ...thing, ratio: Math.round(measure(thing) * 100) / 100 })).filter(({ ratio, needs }) => ratio < needs).map(({ kind, name, ratio, needs }) => ({ kind, name, ratio, needs })) };
}

// What both files of this check use (steps-screen-contrast.cjs and steps-screen-contrast-pages.cjs). With VAM_CONTRAST_SHRINK=1 run them one after the other: both write the list.
const KNOWN = path.join(__dirname, 'fixtures/color/too-faint.json');
const THEMES = { light: '淺色', dark: '深色' };

/** Collects the worst place of every kind of thing: `淺色 | 地圖 | 字 .vam-hint` → its ratio. */
function collector() {
  const worst = {}, seen = {};
  return {
    worst, seen,
    add(theme, place, { count, kinds, faint }) {
      const key = `${THEMES[theme]} | ${place}`;
      const had = seen[key] ??= { count: 0, kinds: new Set() };
      had.count += count; kinds.forEach(kind => had.kinds.add(kind));
      for (const { kind, name, ratio, needs } of faint) {
        const line = `${key} | ${kind} ${name.replace(/「.*$/, '')}`, one = worst[line] ??= { ratio: 99, names: new Set(), clearly: new Set() };
        if (ratio < one.ratio) Object.assign(one, { ratio, needs, example: name });
        one.names.add(name.replace(/\d+/g, '#'));
        // The edge of a letter is drawn a little differently on another machine: 4.4 is not yet a fault.
        if (ratio < needs - 0.1) one.clearly.add(name.replace(/\d+/g, '#'));
      }
    }
  };
}
/** Compares with the list of what was too faint when this check was made: kind of thing → [its worst ratio, how many different ones]. Nothing may be added to it; what was repaired leaves it. */
function verdict(now, place) {
  const all = fs.existsSync(KNOWN) ? JSON.parse(fs.readFileSync(KNOWN, 'utf8')) : {}, known = Object.fromEntries(Object.entries(all).filter(([line]) => line.split(' | ')[1] === place));
  if (process.env.VAM_CONTRAST_FOUND) fs.appendFileSync(process.env.VAM_CONTRAST_FOUND, Object.entries(now).filter(([, { clearly }]) => clearly.size).map(([line, { ratio, clearly }]) => `${JSON.stringify([line, [ratio, clearly.size]])}\n`).join(''));
  const bad = Object.entries(now).filter(([line, { ratio, clearly }]) => clearly.size && (!known[line] || ratio < known[line][0] - 0.25 || clearly.size > known[line][1]))
    .map(([line, { ratio, needs, example, clearly }]) => `${ratio} (needs ${needs}) ${line}: ${example}${known[line] ? `, it was ${known[line][0]}` : ''}; ${clearly.size} of them${known[line] ? `, there were ${known[line][1]}` : ''}: ${[...clearly].slice(0, 6).join(' ')}`);
  assert.deepEqual(bad, [], 'too faint to read. Give it a colour that follows the theme (Light and dark in CLAUDE.md); tests/fixtures/color/too-faint.json takes no new lines');
  if (process.env.VAM_CONTRAST_SHRINK) {
    const kept = Object.entries(all).filter(([line]) => !known[line] || now[line]).map(([line, was]) => [line, known[line] ? [Math.max(was[0], now[line].ratio), Math.min(was[1], now[line].names.size)] : was]);
    fs.writeFileSync(KNOWN, `{\n${kept.map(([line, value]) => `  ${JSON.stringify(line)}: [${value.join(', ')}]`).join(',\n')}\n}\n`);
    return;
  }
  assert.deepEqual(Object.keys(known).filter(line => !now[line]), [], 'these can be read now: take them off the list with VAM_CONTRAST_SHRINK=1 and this test');
}
function chromeOr(t) {
  const chrome = require('./support-sharing-viewer.cjs').findChrome();
  assert.ok(chrome || !process.env.CI, 'CI has no Chrome to look at the screens with');
  if (!chrome) t.skip('no Chrome on this machine; CI has one');
  return chrome;
}

module.exports = { THEMES, collector, verdict, chromeOr, drawBlocks, pixelsOf, ratioOf, tooFaint };
