// Starts the shipped main.js on the page of obsidian.js: what it asks of node and of Obsidian, then the plugin itself.
import * as state from "@codemirror/state";
import * as editor from "@codemirror/view";
import YAML from "yaml";

/** SHA-256 of a text (FIPS 180-4), because a page has no `node:crypto`. */
function sha256(text) {
  const bytes = [...new TextEncoder().encode(text)], length = bytes.length * 8, primes = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
  const part = x => Math.floor((x - Math.floor(x)) * 2 ** 32) >>> 0, k = primes.map(p => part(Math.cbrt(p))), h = primes.slice(0, 8).map(p => part(Math.sqrt(p)));
  bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(length / 2 ** (8 * i)) & 255);
  const turn = (x, n) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < bytes.length; at += 64) {
    const w = Array.from({ length: 16 }, (_, i) => (bytes[at + 4 * i] << 24) | (bytes[at + 4 * i + 1] << 16) | (bytes[at + 4 * i + 2] << 8) | bytes[at + 4 * i + 3]);
    for (let i = 16; i < 64; i++) w[i] = (w[i - 16] + (turn(w[i - 15], 7) ^ turn(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (turn(w[i - 2], 17) ^ turn(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
    let [a, b, c, d, e, f, g, z] = h;
    for (let i = 0; i < 64; i++) {
      const one = (z + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i]) | 0, two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [z, g, f, e, d, c, b, a] = [g, f, e, (d + one) | 0, c, b, a, (one + two) | 0];
    }
    [a, b, c, d, e, f, g, z].forEach((value, i) => { h[i] = (h[i] + value) >>> 0; });
  }
  return h.map(value => value.toString(16).padStart(8, "0")).join("");
}
const none = () => { throw Object.assign(new Error("not in this page"), { code: "ENOENT" }); };
/** A module of node that this page does not have: loading it is fine, using it fails like a missing file. */
const absent = own => new Proxy(own, { get: (all, name) => (name in all ? all[name] : name === "__esModule" ? undefined : none) });
const parts = path => path.split("/").filter(Boolean);
const path = { sep: "/", join: (...all) => all.join("/").replace(/\/+/g, "/"), basename: (at, end = "") => { const name = parts(at).at(-1) ?? ""; return end && name.endsWith(end) ? name.slice(0, -end.length) : name; }, dirname: at => at.split("/").slice(0, -1).join("/") || "/", extname: at => /\.[^./]*$/.exec(at)?.[0] ?? "", resolve: (...all) => all.at(-1), relative: (_, to) => to, isAbsolute: at => at.startsWith("/"), normalize: at => at };
path.posix = path.win32 = path;
const modules = {
  obsidian: { ...window.page.names, parseYaml: text => YAML.parse(text), stringifyYaml: value => YAML.stringify(value, null, { nullStr: "", lineWidth: 0, aliasDuplicateObjects: false }) },
  "@codemirror/state": state, "@codemirror/view": editor, path, crypto: absent({ randomUUID: () => crypto.randomUUID(), createHash: () => { let all = ""; const hash = { update(text) { all += text; return hash; }, digest: () => sha256(all) }; return hash; } }),
  os: absent({ homedir: () => "/home", tmpdir: () => "/tmp", platform: () => "linux" }), fs: absent({ existsSync: () => false, readdirSync: () => [], constants: {} }), buffer: { Buffer: absent({}) },
  // A page can not ask how much memory its programs use.
  electron: absent({ remote: undefined })
};
window.process = { platform: "linux", env: {}, versions: {}, nextTick: run => queueMicrotask(run), on() {}, once() {}, off() {} };
window.require = name => modules[name.replace(/^node:/, "")] ?? absent({});
window.wrong = [];
window.addEventListener("error", event => /ResizeObserver loop/.test(event.message) || window.wrong.push(String(event.error?.stack ?? event.message)));
window.addEventListener("unhandledrejection", event => window.wrong.push(String(event.reason?.stack ?? event.reason)));
/** Runs the plugin on these files and opens the map. */
window.startApp = async ({ files, settings, map }) => {
  window.SAVED = settings;
  const module = { exports: {} };
  new Function("module", "exports", "require", window.MAIN)(module, module.exports, window.require);
  const app = (window.app = window.page.newApp(files, text => YAML.parse(text) ?? {})), Plugin = module.exports.default ?? module.exports;
  const plugin = (window.plugin = new Plugin(app, { id: "visual-agent-map", version: "0.0.0", dir: ".obsidian/plugins/visual-agent-map" }));
  app.plugins.plugins["visual-agent-map"] = plugin;
  await plugin.onload(); await plugin.ready;
  await plugin.activateView(map);
};
