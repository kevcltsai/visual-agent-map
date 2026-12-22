// Runs Code.gs on this computer, for trying the feedback windows without Google: every "mail" becomes a folder on disk.
// Usage: node tools/feedback-receiver/local-server.mjs <output folder> [port]; then build VAM with FEEDBACK_ENDPOINT set to the address it prints.
// Like Google, it answers a POST with a redirect to a second address that holds the reply.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { createContext, runInContext } from "node:vm";

const [folder, port = "8899"] = process.argv.slice(2);
if (!folder) throw new Error("Give the folder for the received mails.");
const out = resolve(folder);
const cache = new Map();
const properties = new Map();
const replies = new Map();
let count = 0;

function save(mail) {
  const place = join(out, String(++count).padStart(3, "0"));
  mkdirSync(place, { recursive: true });
  const { attachments = [], ...text } = mail;
  writeFileSync(join(place, "mail.json"), JSON.stringify(text, null, 2));
  for (const { name, bytes } of attachments) writeFileSync(join(place, name), Buffer.from(bytes));
  process.stdout.write(`${text.subject} -> ${place}\n`);
}

const context = createContext({
  console,
  ContentService: { MimeType: {}, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
  Session: { getEffectiveUser: () => ({ getEmail: () => "mailbox@example.com" }) },
  Utilities: { base64Decode: text => [...Buffer.from(text, "base64")], newBlob: (bytes, type, name) => ({ bytes, type, name }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: key => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }) },
  PropertiesService: {
    getScriptProperties: () => ({ getProperty: key => properties.get(key) ?? null, setProperty: (key, value) => properties.set(key, value) })
  },
  MailApp: { getRemainingDailyQuota: () => 100, sendEmail: save }
});
runInContext(readFileSync(new URL("Code.gs", import.meta.url), "utf8"), context);

createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  if (request.method === "GET") {
    const reply = replies.get(url.searchParams.get("id"));
    response.writeHead(reply ? 200 : 404, { "content-type": "application/json" }).end(reply ?? "");
    return;
  }
  const parts = [];
  request.on("data", part => parts.push(part));
  request.on("end", () => {
    const id = String(replies.size + 1);
    replies.set(id, context.doPost({ postData: { contents: Buffer.concat(parts).toString("utf8") } }).text);
    response.writeHead(302, { location: `/echo?id=${id}` }).end();
  });
}).listen(Number(port), "127.0.0.1", () => process.stdout.write(`http://127.0.0.1:${port}/exec\n`));
