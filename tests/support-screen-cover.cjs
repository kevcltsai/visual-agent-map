// What may not happen by itself on the map: a bar that floats over the cards without the program knowing, a button that lies under
// something else, and a map that moves because a card was clicked. Read from the real screen, so a new bar needs no line anywhere here.
// The faults of 2026-12-27 (B20, B49, B50, B62): every bar was placed on its own, and the buttons of a card made room by moving the map.

/** Runs in the page. `unknown`: what floats over the cards and is not in floatingControlRects(), the list that placing things asks. */
function readCover() {
  const shown = element => {
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || getComputedStyle(element).visibility === 'hidden') return false;
    for (let at = element; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < 0.05) return false;
    return true;
  };
  const name = element => (element.getAttribute('class') || element.tagName).split(' ').slice(0, 2).join('.');
  const said = element => (element.getAttribute('aria-label') || element.textContent).trim().slice(0, 30);
  // An exported page has no Obsidian and no list to ask.
  if (!window.app) return { unknown: [], covered: [] };
  const view = app.workspace.activeLeaf.view, canvas = document.querySelector('.vam-canvas');
  const known = view.keyboardNav.floatingControlRects();
  const inside = (box, of) => box.left >= of.left - 1 && box.top >= of.top - 1 && box.right <= of.right + 1 && box.bottom <= of.bottom + 1;
  // The style window stands beside its button only until the user has picked.
  const floating = [...canvas.querySelectorAll('.vam-canvas-overlay > :not(.vam-style-popover)')].filter(shown);
  const unknown = floating.filter(element => !known.some(rect => inside(element.getBoundingClientRect(), rect))).map(name);
  // The words and buttons inside a card move with the map, so a bar over them is no fault; the row of buttons beside a chosen card is placed by VAM.
  // What the user opened (a menu, a window, the reading view) may lie over the rest until it is closed.
  const covered = [];
  for (const [at, one] of floating.entries()) for (const other of floating.slice(at + 1)) {
    const a = one.getBoundingClientRect(), b = other.getBoundingClientRect();
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) covered.push(`${name(one)} and ${name(other)} lie over each other`);
  }
  for (const button of document.querySelectorAll('button,a,input,select,textarea,[role=button],[role=tab],.clickable-icon')) {
    if (!shown(button) || (button.closest('.vam-node') && !button.closest('.vam-card-tools'))) continue;
    const box = button.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2, top = document.elementFromPoint(x, y);
    if (top && (button.contains(top) || top.contains(button) || top.closest('.menu,.modal-container,.vam-level-read'))) continue;
    covered.push(`「${said(button)}」 lies ${top ? `under ${name(top)}` : `outside the window at ${Math.round(x)}, ${Math.round(y)}`}`);
  }
  return { unknown, covered };
}

/** Clicks each card that stands whole on the canvas and gives what went wrong, one line each, and how many cards were clicked. */
async function clickCards(page, width, height) {
  const { evaluate, press, quiet, send } = page, wrong = [], frame = "document.querySelector('.vam-stage').style.transform";
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await quiet();
  const look = async when => { const { unknown, covered } = await evaluate(`(${readCover})()`); wrong.push(...unknown.map(what => `${width}x${height}, ${when}: ${what} floats over the cards and is not in floatingControlRects()`), ...covered.map(what => `${width}x${height}, ${when}: ${what}`)); };
  await look('nothing chosen');
  let clicked = 0;
  for (const id of await evaluate("[...document.querySelectorAll('.vam-node')].map(card => card.dataset.nodeId)")) {
    const at = await evaluate(`(() => { const card = document.querySelector('.vam-node[data-node-id="${id}"]'), box = card.getBoundingClientRect(), all = document.querySelector('.vam-canvas').getBoundingClientRect(), x = box.left + 30, y = box.top + 16; return box.left >= all.left && box.right <= all.right && box.top >= all.top && box.bottom <= all.bottom && card.contains(document.elementFromPoint(x, y)) ? [x, y] : null; })()`);
    if (!at) continue;
    clicked++;
    // Chosen, added to what is chosen and taken out again (Ctrl or ⌘), and its menu opened: each a way that moved the map on its own.
    for (const [how, done] of [[{}, 'clicked'], [{ modifiers: 2 }, 'clicked with Ctrl'], [{ modifiers: 2 }, 'clicked with Ctrl again'], [{ button: 'right' }, 'clicked with the right button']]) {
      const before = await evaluate(frame);
      // The map may move a moment after the click, once the pointer has left the card.
      await press(...at, how); await new Promise(over => setTimeout(over, 400)); await quiet();
      const after = await evaluate(frame);
      if (after !== before) { wrong.push(`${width}x${height}, ${id} ${done}: the map moved from ${before} to ${after}`); break; }
      if (!how.button) await look(`${id} ${done}`);
    }
    await evaluate("document.querySelectorAll('.menu').forEach(menu => menu.remove())");
  }
  return { wrong, clicked };
}
/** The words of the test map that each arrangement of the map shows, `{ <direction>: [<word>, …] }`: an arrangement may move things, not leave them out. */
async function wordsByLayout({ evaluate, quiet }, directions) {
  const words = {};
  for (const direction of directions) {
    await evaluate(`app.workspace.activeLeaf.view.layoutControls.setLayout({ direction: ${JSON.stringify(direction)} })`);
    await new Promise(done => setTimeout(done, 300)); await quiet();
    // Laid out anew the map is shown whole, and from afar a card shows its title only.
    await evaluate('(() => { const { view } = app.workspace.activeLeaf; view.map.viewport.zoom = 0.8; view.render(); })()'); await quiet();
    const now = await evaluate('app.workspace.activeLeaf.view.map.layout?.direction ?? "right"');
    if (now !== direction) throw new Error(`the map is laid out ${now}, not ${direction}`);
    words[direction] = await evaluate(`[...new Set([...document.querySelectorAll('.vam-canvas *')].filter(element => { const box = element.getBoundingClientRect(); return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== 'hidden'; }).flatMap(element => [...element.childNodes].flatMap(node => (node.nodeType === 3 && node.data.match(/〔[^〕]*〕/g)) || [])))].sort()`);
  }
  return words;
}
module.exports = { wordsByLayout, clickCards, readCover };
