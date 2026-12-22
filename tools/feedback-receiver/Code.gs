/**
 * Receives VAM's survey answers and problem reports and mails them to the mailbox this script belongs to.
 * It runs in the Google account of that mailbox (see README.md) and can do one thing: send a mail to its own owner.
 * The address is public, so everything that arrives is checked, cut to size and counted.
 */
const MAX_REQUEST = 3000000;
const MAX_BODY = 40000;
const MAX_ZIP = 2000000;
/** Google lets a free account mail 100 recipients a day; some are left for the owner's own mail. */
const MAX_PER_DAY = 80;
const SUBJECTS = { survey: "[VAM 問卷]", report: "[VAM 回報]" };

function doPost(event) {
  try {
    return answer(receive(event && event.postData ? event.postData.contents : ""));
  } catch (error) {
    console.error(String(error));
    return answer("failed");
  }
}
/** Opening the address in a browser shows that it works. */
function doGet() {
  return answer(null);
}
function answer(problem) {
  const reply = problem ? { ok: false, problem: problem } : { ok: true };
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

/** Null when the mail was sent, or was sent before; otherwise why it was refused. */
function receive(text) {
  if (!text || text.length > MAX_REQUEST) return "size";
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return "format";
  }
  if (!data || data.format !== 1 || !Object.keys(SUBJECTS).includes(data.kind)) return "format";
  if (!/^[0-9a-f-]{36}$/.test(data.id) || typeof data.body !== "string" || !data.body.trim()) return "format";
  const version = /v(\d{1,4}\.\d{1,4}\.\d{1,4})$/.exec(String(data.subject));
  const mail = {
    to: Session.getEffectiveUser().getEmail(),
    subject: SUBJECTS[data.kind] + (version ? " v" + version[1] : ""),
    body: data.body.slice(0, MAX_BODY),
    name: "VAM"
  };
  if (/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(data.replyTo) && data.replyTo.length < 255) {
    mail.replyTo = data.replyTo;
    mail.body += "\n\n回信給：" + data.replyTo;
  }
  if (data.attachment) {
    const bytes = Utilities.base64Decode(String(data.attachment.base64));
    // "PK": a ZIP file; nothing else is passed on.
    if (bytes.length > MAX_ZIP || bytes[0] !== 80 || bytes[1] !== 75) return "attachment";
    mail.attachments = [Utilities.newBlob(bytes, "application/zip", "vam-report-" + data.id.slice(0, 8) + ".zip")];
  }
  return sendOnce(data.id, mail);
}

/** One at a time, so that two tries of the same message cannot both be sent. */
function sendOnce(id, mail) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return "busy";
  try {
    const cache = CacheService.getScriptCache();
    if (cache.get(id)) return null;
    const store = PropertiesService.getScriptProperties();
    const today = new Date().toISOString().slice(0, 10);
    const saved = JSON.parse(store.getProperty("sent") || "{}");
    const count = saved.day === today ? saved.count : 0;
    if (count >= MAX_PER_DAY) return "full";
    MailApp.sendEmail(mail);
    cache.put(id, "1", 21600);
    store.setProperty("sent", JSON.stringify({ day: today, count: count + 1 }));
    return null;
  } finally {
    lock.releaseLock();
  }
}
