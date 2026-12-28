/**
 * The page a live figure runs in. The figure's code was written by an AI, so it never touches Obsidian:
 * 1. the page is a sandboxed frame (its own process in Obsidian's Chromium), and
 * 2. the code runs in a worker inside it, which has no page, no network (CSP) and can be ended at any time.
 * Only this file's own code runs in the page itself. The code gets a 2D drawing context that is painted by the processor: a graphics
 * card kept busy by a shader froze all of Obsidian for over ten seconds in a test, also after the figure was closed.
 */

/**
 * Stands before the figure's code in the worker, as text: it is not part of the plugin's own bundle scope. All of it is inside one
 * function, so the code after it sees only `figure`: not what sends messages (it could fake a sign of life or send endless text), and no
 * way to a graphics card, the network or a file. It starts the figure once the code after it has run.
 */
const WORKER_BEFORE = `"use strict";
let figure;
(() => {
  const send = self.postMessage.bind(self), every = self.setInterval.bind(self), next = self.requestAnimationFrame.bind(self), later = self.setTimeout.bind(self), clock = performance.now.bind(performance);
  // Every canvas in here is painted by the processor, also one made from the constructor of the one the code is given.
  const context = OffscreenCanvas.prototype.getContext;
  const fixed = value => ({ value, writable: false, configurable: false });
  Object.defineProperty(OffscreenCanvas.prototype, "getContext", fixed(function (kind) { return kind === "2d" ? context.call(this, "2d", { willReadFrequently: true }) : null; }));
  for (const name of ["postMessage", "fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "WebTransport", "EventSource", "importScripts", "Worker", "SharedWorker", "BroadcastChannel", "indexedDB", "caches", "WebAssembly", "OffscreenCanvas", "FontFace", "fonts", "navigator", "RTCPeerConnection", "require", "module", "process", "Buffer", "webkitRequestFileSystem", "webkitRequestFileSystemSync", "webkitResolveLocalFileSystemURL", "webkitResolveLocalFileSystemSyncURL"])
    for (let level = self; level && level !== Object.prototype; level = Object.getPrototypeOf(level))
      if (level === self || Object.prototype.hasOwnProperty.call(level, name)) try { Object.defineProperty(level, name, fixed(undefined)); } catch {}
  let ctx, size, look, still = false, values = {}, run = null, began = 0, asked = false;
  // Cut: inside, the fault is never shown; the reader gets one fixed sentence and the picture
  const fail = error => send({ kind: "error", text: String(error && error.message || error).slice(0, 300) });
  const paint = now => {
    asked = false;
    try {
      const seconds = Math.min(15, Math.max(0.2, Number(figure.seconds) || 3));
      const t = run === null ? 0 : still ? 1 : Math.min(1, Math.max(0, (now - began) / 1000 / seconds));
      ctx.setTransform(size.scale, 0, 0, size.scale, 0, 0);
      ctx.clearRect(0, 0, size.width, size.height);
      ctx.save();
      const said = figure.draw(ctx, { ...values, run }, t, { width: size.width, height: size.height, ...look });
      ctx.restore();
      // Cut: inside, the figure's own one line; nothing the reader wrote
      send({ kind: "said", text: typeof said === "string" ? said.slice(0, 200) : "" });
      if (run !== null && t < 1) ask();
    } catch (error) { fail(error); }
  };
  const ask = () => { if (!asked) { asked = true; next(paint); } };
  self.addEventListener("message", ({ data, isTrusted }) => {
    if (!isTrusted) return;
    if (data.look) look = data.look;
    if (data.canvas) {
      const { canvas } = data;
      still = data.still;
      size = { width: figure.width, height: figure.height, scale: 2 };
      canvas.width = size.width * 2;
      canvas.height = size.height * 2;
      ctx = canvas.getContext("2d");
    }
    if (data.values) values = data.values;
    if (data.run !== undefined) { run = data.run; began = clock(); }
    ask();
  });
  later(() => {
    if (!figure || typeof figure.draw !== "function") return fail("no figure");
    figure.width = Math.min(1000, Math.max(200, Number(figure.width) || 640));
    figure.height = Math.min(1000, Math.max(120, Number(figure.height) || 400));
    // Cut: inside, a description this long is no figure: it is refused and the picture stays
    send({ kind: "ready", spec: JSON.stringify({ title: figure.title, width: figure.width, height: figure.height, controls: figure.controls, drag: figure.drag }).slice(0, 5000) });
    every(() => send({ kind: "beat" }), 200);
  }, 0);
})();
`;

/** Runs in the page: starts the worker, hands on what the two sides say (at most one message of a kind per 50 ms) and reports drags. */
const PAGE = `
const canvas = document.querySelector("canvas"), up = message => parent.postMessage({ vamLiveFigure: message }, "*");
const worker = new Worker(URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" })));
const waiting = new Map();
setInterval(() => { for (const message of waiting.values()) up(message); waiting.clear(); }, 50);
worker.onmessage = ({ data }) => { if (data && typeof data.kind === "string" && waiting.size < 8) waiting.set(data.kind, data); };
// Cut: inside, the fault is never shown; the reader gets one fixed sentence and the picture
worker.onerror = event => { event.preventDefault(); waiting.set("error", { kind: "error", text: String(event.message).slice(0, 300) }); };
addEventListener("message", event => {
  if (event.source !== parent) return;
  const { start, ...rest } = event.data;
  if (!start) return worker.postMessage(rest);
  const off = canvas.transferControlToOffscreen();
  worker.postMessage({ ...rest, canvas: off }, [off]);
});
let from = null;
canvas.onpointerdown = event => { from = event; canvas.setPointerCapture(event.pointerId); };
canvas.onpointermove = event => { if (from) { up({ kind: "drag", x: (event.clientX - from.clientX) / innerWidth, y: (event.clientY - from.clientY) / innerHeight }); from = event; } };
// The keyboard is in here after a drag: what leaves the figure outside does so in here too.
addEventListener("keydown", event => { if (event.key === "Escape") up({ kind: "leave" }); });
canvas.onpointerup = canvas.onpointercancel = () => { from = null; };
`;

const CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";
/** A text as a JavaScript string that cannot end the script element it stands in. */
const literal = (text: string): string =>
  JSON.stringify(text).replace(/[<\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** The whole page for a figure's code, for `srcdoc` of a frame with `sandbox="allow-scripts"`. */
export function liveFigurePage(code: string): string {
  const source = `${WORKER_BEFORE}(() => {\n${code}\n})();`;
  return `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}canvas{display:block;width:100%;height:100%;touch-action:none;cursor:grab}canvas:active{cursor:grabbing}</style><canvas></canvas><script>const SOURCE=${literal(source)};${PAGE}</script>`;
}
