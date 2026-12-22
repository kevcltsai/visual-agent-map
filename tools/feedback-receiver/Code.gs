/**
 * Receives VAM's survey answers and problem reports and mails them to the mailbox this script belongs to.
 * It runs in the Google account of that mailbox (see README.md) and can do two things: send a mail to its own owner, and,
 * once a GitHub key is stored in its script properties, open a public issue from the words of a problem report.
 * The address is public, so everything that arrives is checked, cut to size and counted.
 */
const MAX_REQUEST = 3000000;
const MAX_BODY = 40000;
const MAX_ZIP = 2000000;
/** Google lets a free account mail 100 recipients a day; some are left for the owner's own mail. */
const MAX_PER_DAY = 80;
/** The issues are public: junk must not fill the repository. Reports above this still arrive as mail. */
const MAX_ISSUES_PER_DAY = 10;
const REPOSITORY = "kevcltsai/visual-agent-map";
const SUBJECTS = { survey: "[VAM 問卷]", report: "[VAM 回報]" };

function doPost(event) {
  try {
    return answer(receive(event && event.postData ? event.postData.contents : ""));
  } catch (error) {
    console.error(String(error));
    return answer("failed: " + kindOf(error));
  }
}
/** Only the kind: the address is public, and Google's own words can name the account. */
function kindOf(error) {
  const text = String(error);
  if (/permission|authoriz|權限|授權/i.test(text)) return "permission";
  if (/too many times|limit|quota|配額|次數/i.test(text)) return "quota";
  return (error && error.name) || "other";
}
/** Run this once in the editor before deploying: Google asks for every permission, and a mail shows that sending works. */
function testMail() {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "VAM 測試信", "寄信正常");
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
  return sendOnce(data.id, mail, data.kind === "report" ? data.issue : null, version ? version[1] : "");
}

/** One at a time, so that two tries of the same message cannot both be sent. */
function sendOnce(id, mail, issue, version) {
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
    // Throws when sending is not allowed, so that no issue is opened for a report that then cannot be mailed.
    if (MailApp.getRemainingDailyQuota() < 1) return "full";
    if (issue) mail.body += "\n\n" + issueNote(id, issue, version, store, today);
    MailApp.sendEmail(mail);
    cache.put(id, "1", 21600);
    store.setProperty("sent", JSON.stringify({ day: today, count: count + 1 }));
    return null;
  } finally {
    lock.releaseLock();
  }
}

/** Run this once in the editor after storing the key: Google asks for the permission, and the log says whether the key works. GitHub refuses an issue without a title (422), and only after checking the key, so nothing is opened. */
function testGitHub() {
  const key = PropertiesService.getScriptProperties().getProperty("GITHUB_KEY");
  if (!key) return console.log("找不到 GITHUB_KEY");
  const reply = UrlFetchApp.fetch("https://api.github.com/repos/" + REPOSITORY + "/issues", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + key.trim(), Accept: "application/vnd.github+json" },
    payload: "{}",
    muteHttpExceptions: true
  });
  console.log(reply.getResponseCode() === 422 ? "GitHub 正常" : "GitHub 回應 " + reply.getResponseCode());
}
/** Run one of these in the editor to stop or go on opening issues. Mails keep arriving either way. */
function stopIssues() {
  PropertiesService.getScriptProperties().setProperty("issues", "off");
}
function startIssues() {
  PropertiesService.getScriptProperties().setProperty("issues", "on");
}

/** Opens the issue and says in the mail what became of it. A failure here must never cost the user the report. */
function issueNote(id, issue, version, store, today) {
  const cache = CacheService.getScriptCache();
  const opened = cache.get("issue-" + id);
  if (opened) return "GitHub issue：" + opened;
  const key = store.getProperty("GITHUB_KEY");
  const text = typeof issue.text === "string" ? issue.text.trim().slice(0, 4000) : "";
  if (!key || !text || store.getProperty("issues") === "off") return "沒有開 GitHub issue：目前關閉。";
  const saved = JSON.parse(store.getProperty("issued") || "{}");
  const count = saved.day === today ? saved.count : 0;
  if (count >= MAX_ISSUES_PER_DAY) return "沒有開 GitHub issue：今天已經開了 " + count + " 個。";
  try {
    // Counted first: an answer that gets lost must not make room for more.
    store.setProperty("issued", JSON.stringify({ day: today, count: count + 1 }));
    const response = UrlFetchApp.fetch("https://api.github.com/repos/" + REPOSITORY + "/issues", {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: "Bearer " + key.trim(), Accept: "application/vnd.github+json" },
      payload: JSON.stringify(publicIssue(text, issue.error, version)),
      muteHttpExceptions: true
    });
    if (response.getResponseCode() !== 201) return "沒有開成 GitHub issue：" + response.getResponseCode();
    const url = JSON.parse(response.getContentText()).html_url;
    cache.put("issue-" + id, url, 21600);
    return "GitHub issue：" + url;
  } catch (error) {
    console.error(String(error));
    return "沒有開成 GitHub issue：連不上 GitHub（" + kindOf(error) + "）。";
  }
}

/** Only the user's words, the version and the kind of error; the address and the ZIP stay in the mail. */
function publicIssue(text, error, version) {
  const words = withoutPrivate(text);
  const first = words.split("\n")[0].trim();
  const lines = [plainText(words), "---"];
  if (typeof error === "string" && error.trim()) lines.push("Error: " + plainText(withoutPrivate(error.slice(0, 500))));
  lines.push("VAM " + (version || "?") + " · Sent by a user from the problem report window in VAM.");
  return { title: plainName(first.length > 70 ? first.slice(0, 70) + "…" : first), body: lines.join("\n\n") };
}

/** What people paste without thinking: addresses, links, file paths, keys and phone numbers. */
function withoutPrivate(text) {
  return text
    .replace(/[^\s@<>()，。、：；]+@[^\s@<>()，。、：；]+\.[a-z]{2,}/gi, "[email]")
    .replace(/\b[a-z][a-z\d+.-]*:\/\/\S+/gi, "[link]")
    .replace(/\bwww\.\S+/gi, "[link]")
    .replace(/\[\[[^\]\n]+\]\]/g, "[note]")
    .replace(/(?:\b[a-z]:\\|\\\\|~\/|\/(?:Users|home|Volumes|mnt|var|tmp|private)\/)[^\n"'`<>|，。；]*/gi, "[path]")
    .replace(/(^|[\s(（「：:])\/[^\s/，。；」）)]+(?:\/[^\s/，。；」）)]+)+/g, "$1[path]")
    .replace(/[^\s"'`<>|，。；：、（「/\\]+(?:[/\\][^\n"'`<>|，。；：/\\]+)*[/\\][^\n"'`<>|，。；：/\\]+\.(?:md|markdown|canvas|txt|csv|json|pdf|docx?|xlsx?|pptx?|rtf|epub|png|jpe?g|gif|svg|webp|heic|html?|zip)\b/gi, "[path]")
    .replace(/[^\s"'`<>|，。；：、\/\\]+\.(?:md|markdown|canvas|txt|csv|json|pdf|docx?|xlsx?|pptx?|rtf|epub|png|jpe?g|gif|svg|webp|heic|html?|zip)\b/gi, "[file]")
    .replace(/\b(?:sk|ghp|gho|github_pat|xox[a-z]|AIza)[\w-]{12,}/g, "[key]")
    .replace(/\+?\d(?:[ -]?\d){7,}/g, "[number]");
}
/** GitHub must show the words as typed: no mention, reference, picture, link or heading comes out of them. */
function plainName(text) {
  return text.replace(/([@#])/g, "$1\u200b");
}
function plainText(text) {
  return plainName(text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/([\\`*_{}[\]()#+\-!|~>])/g, "\\$1"));
}
