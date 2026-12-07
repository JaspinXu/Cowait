#!/usr/bin/env node
import { createRequire as __cowaitRequire } from 'node:module'; const require = __cowaitRequire(import.meta.url);

// src/exepath.ts
function blockCwdPrograms(env = process.env, platform = process.platform) {
  if (platform === "win32") env.NoDefaultCurrentDirectoryInExePath = "1";
}
blockCwdPrograms();

// src/hook.ts
import fs3 from "node:fs";
import { pathToFileURL } from "node:url";

// src/paths.ts
import os from "node:os";
import path2 from "node:path";

// src/runtime.ts
import path from "node:path";
import { fileURLToPath } from "node:url";
function packageRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}
var BUNFS = /^\/?(?:\$bunfs[\\/]|b:[\\/]~bun[\\/])/i;
function isBunfsPath(p) {
  let s = p;
  if (s.startsWith("file:")) {
    try {
      s = decodeURIComponent(s.replace(/^file:\/\//, ""));
    } catch {
      s = s.replace(/^file:\/\//, "");
    }
  }
  return BUNFS.test(s);
}
var compiledOverride = null;
function isCompiled() {
  if (compiledOverride !== null) return compiledOverride;
  if (!process.versions.bun) return false;
  const main2 = globalThis.Bun?.main;
  return [typeof main2 === "string" ? main2 : "", import.meta.url, process.argv[1] ?? ""].some((p) => p && isBunfsPath(p));
}

// src/paths.ts
function dataDir() {
  if (process.env.COWAIT_HOME) return process.env.COWAIT_HOME;
  if (isCompiled()) return path2.join(os.homedir(), ".cowait");
  const root = packageRoot();
  if (!root.split(path2.sep).includes("node_modules")) return path2.join(root, "data");
  return path2.join(os.homedir(), ".cowait");
}
function normPath(p) {
  const s = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:(\/|$)/i.test(s) ? s.toLowerCase() : s;
}
function within(dir, root) {
  const d = normPath(dir);
  const r = normPath(root);
  return d === r || d.startsWith(r + "/");
}
var paths = {
  events: () => path2.join(dataDir(), "events.jsonl"),
  /** The previous log, kept once the hook started a new one past its size cap. */
  eventsPrev: () => path2.join(dataDir(), "events.1.jsonl"),
  state: () => path2.join(dataDir(), "state.json"),
  config: () => path2.join(dataDir(), "config.json"),
  feedback: () => path2.join(dataDir(), "feedback"),
  decks: () => path2.join(dataDir(), "decks"),
  lock: () => path2.join(dataDir(), "panel.lock")
};

// src/fsutil.ts
import fs from "node:fs";
import path3 from "node:path";
function privateMode(p, kind, platform = process.platform) {
  if (platform === "win32" || !within(p, dataDir())) return void 0;
  return kind === "dir" ? 448 : 384;
}
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: privateMode(dir, "dir") });
}
function parseJson(text) {
  return JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text);
}
function readJson(file, fallback) {
  try {
    return parseJson(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function appendLine(file, line) {
  ensureDir(path3.dirname(file));
  fs.appendFileSync(file, line + "\n", { mode: privateMode(file, "file") });
}

// src/testdetect.ts
var RUNNERS = /* @__PURE__ */ new Set(["jest", "vitest", "mocha", "ava", "pytest", "py.test", "tox", "nox", "rspec", "phpunit", "ctest", "unittest"]);
var WRAPPERS = /* @__PURE__ */ new Set(["npx", "bunx", "uvx", "time", "sudo", "exec", "env", "command"]);
var RUN_WRAPPERS = /* @__PURE__ */ new Set(["uv", "poetry", "pipenv", "pdm", "hatch", "rye"]);
var VALUE_FLAGS = {
  npm: /* @__PURE__ */ new Set(["-w", "--workspace", "--prefix"]),
  pnpm: /* @__PURE__ */ new Set(["-F", "--filter", "-C", "--dir"]),
  yarn: /* @__PURE__ */ new Set(["--cwd"]),
  bun: /* @__PURE__ */ new Set(["-F", "--filter", "--cwd"])
};
var TEST_VERB = /* @__PURE__ */ new Set(["go", "dotnet", "deno", "swift", "mix", "flutter", "dart"]);
var PYTHON = /^python(\d+(\.\d+)?)?(\.exe)?$|^py$/;
function positional(words, valueFlags) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    if (!words[i].startsWith("-")) out.push(words[i]);
    else if (valueFlags?.has(words[i])) i++;
  }
  return out;
}
function segmentIsTest(segment) {
  const w = segment.trim().split(/\s+/).filter(Boolean);
  for (let guard = 0; guard < 6 && w.length; guard++) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]) || WRAPPERS.has(w[0])) w.shift();
    else if (RUN_WRAPPERS.has(w[0]) && w[1] === "run") w.splice(0, 2);
    else if ((w[0] === "pnpm" || w[0] === "yarn") && (w[1] === "exec" || w[1] === "dlx")) w.splice(0, 2);
    else if (w[0] === "bundle" && w[1] === "exec") w.splice(0, 2);
    else if (PYTHON.test(w[0]) && w[1] === "-m") w.splice(0, 2);
    else break;
  }
  if (!w.length) return false;
  const cmd = w[0].split(/[\\/]/).pop().replace(/\.(cmd|exe|bat)$/i, "");
  const args = w.slice(1).filter((a) => !a.startsWith("-"));
  if (RUNNERS.has(cmd)) return true;
  if (cmd === "playwright") return args[0] === "test";
  if (["npm", "pnpm", "yarn", "bun"].includes(cmd)) {
    const a = positional(w.slice(1), VALUE_FLAGS[cmd]);
    if (a[0] === "test" || a[0] === "t" || a[0]?.startsWith("test:")) return true;
    if (a[0] === "run") return /^test(\b|:)/.test(a[1] ?? "");
    return cmd !== "npm" && RUNNERS.has(a[0] ?? "");
  }
  if (cmd === "manage.py") return args[0] === "test";
  if (PYTHON.test(cmd)) return /(^|[\\/])manage\.py$/.test(args[0] ?? "") && args[1] === "test";
  if (TEST_VERB.has(cmd)) return args[0] === "test";
  if (cmd === "cargo") return args[0] === "test" || args[0] === "nextest";
  if (cmd === "make") return args.includes("test") || args.includes("check");
  if (/^mvnw?$/.test(cmd)) return args.includes("test") || args.includes("verify");
  if (/^gradlew?$/.test(cmd)) return args.some((a) => a === "test" || a === "check" || a.endsWith(":test"));
  return false;
}
function isTestCommand(command) {
  return command.split(/&&|\|\||;|\||\n/).some(segmentIsTest);
}
var FAIL_PATTERNS = [
  /\b[1-9]\d*\s+(failed|failing|failures?)\b/i,
  /\b[1-9]\d*\s+errors?\b(?!\s*=\s*0)/i,
  /^\s*FAIL\b/m,
  /^--- FAIL/m,
  /test result: FAILED/,
  /\bFAILED\s*\((failures|errors)=/,
  /^FAILED\b/m,
  /Tests?:\s+[^\n]*\b[1-9]\d* failed/i,
  /BUILD FAILURE/
];
var PASS_PATTERNS = [
  /\b\d+\s+(passed|passing)\b/i,
  /test result: ok\b/,
  /^ok\s+\S+/m,
  /^\s*PASS\b/m,
  /^OK(\s*\(|\s*$)/m,
  /\ball tests passed\b/i,
  /BUILD SUCCESS/,
  /Tests?:\s+\d+ passed/i
];
function testOutcome(output) {
  if (!output) return "unknown";
  if (FAIL_PATTERNS.some((r) => r.test(output))) return "fail";
  if (PASS_PATTERNS.some((r) => r.test(output))) return "pass";
  return "unknown";
}

// src/events.ts
var MAX_TEXT = 4e3;
var MAX_PATCH_LINES = 240;
var ESC_SEQ = /\x1b(?:\[[0-?]*[ -/]*[@-~]?|[\]PX^_][^\x07\x1b\n]*(?:\x07|\x1b\\)?|[ -/]*[0-~]?)/g;
var CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
var BIDI = /[\u202a-\u202e\u2066-\u2069\u2028\u2029]/g;
function safeText(s, multiline = false) {
  const out = s.replace(ESC_SEQ, "\u241B");
  return (multiline ? out.replace(/\r\n?/g, "\n") : out.replace(/\r?\n/g, " ")).replace(CONTROLS, "").replace(BIDI, "\u2047");
}
function clip(s, max = MAX_TEXT) {
  const str2 = typeof s === "string" ? s : "";
  return str2.length > max ? str2.slice(0, max) + "\n\u2026" : str2;
}
var lineCount = (s) => s ? s.split("\n").length : 0;
function body(s, max = MAX_TEXT) {
  const full = str(s);
  if (full.length <= max) return { text: safeText(full, true), cut: 0 };
  const end = full.lastIndexOf("\n", max);
  const kept = end > 0 ? full.slice(0, end) : full.slice(0, max) + "\u2026";
  return { text: safeText(kept, true), cut: lineCount(full) - lineCount(kept) };
}
function str(v) {
  return typeof v === "string" ? v : "";
}
var TITLE_MAX = 60;
var MACHINE = /^\s*<(agent-message|task-notification|cross-session-message|teammate-message)[\s>]/;
function machinePrompt(prompt) {
  return MACHINE.test(str(prompt));
}
function promptTitle(prompt) {
  const line = str(prompt).split(/\r?\n/).map((x) => safeText(x).replace(/\s+/g, " ").trim()).find(Boolean);
  if (!line) return void 0;
  const chars = Array.from(line);
  return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX - 1).join("") + "\u2026" : line;
}
function readPatch(resp, cut) {
  const sp = resp?.structuredPatch;
  if (!Array.isArray(sp) || sp.length === 0) return void 0;
  const out = [];
  let budget = MAX_PATCH_LINES;
  for (const h of sp) {
    if (!h || !Array.isArray(h.lines)) continue;
    const all = h.lines.filter((l) => typeof l === "string");
    const lines = all.slice(0, Math.max(0, budget));
    budget -= lines.length;
    for (const l of all.slice(lines.length)) {
      if (l[0] === "+") cut.add++;
      else if (l[0] === "-") cut.del++;
    }
    if (lines.length) out.push({ oldStart: Number(h.oldStart) || 1, newStart: Number(h.newStart) || 1, lines: lines.map((l) => safeText(clip(l, 400))) });
  }
  return out.length ? out : void 0;
}
function hunk(old, next, cut, max = MAX_TEXT) {
  const o = body(old, max);
  const n = body(next, max);
  cut.del += o.cut;
  cut.add += n.cut;
  return { old: o.text, new: n.text };
}
function editInfo(tool, input, resp) {
  const file = safeText(str(input?.file_path) || str(input?.notebook_path) || str(resp?.filePath));
  if (!file) return void 0;
  const cut = { add: 0, del: 0 };
  const patch = readPatch(resp, cut);
  let info;
  switch (tool) {
    case "Edit":
      info = { file, kind: "edit", patch, hunks: patch ? void 0 : [hunk(input?.old_string, input?.new_string, cut)] };
      break;
    case "MultiEdit": {
      const edits = Array.isArray(input?.edits) ? input.edits : [];
      if (!patch)
        for (const e of edits.slice(12)) {
          cut.del += lineCount(str(e?.old_string));
          cut.add += lineCount(str(e?.new_string));
        }
      info = { file, kind: "multiedit", patch, hunks: patch ? void 0 : edits.slice(0, 12).map((e) => hunk(e?.old_string, e?.new_string, cut, 1500)) };
      break;
    }
    case "Write": {
      const created = resp?.type === "create";
      if (patch && !created) info = { file, kind: "write", patch };
      else {
        cut.add = cut.del = 0;
        info = { file, kind: "write", created, hunks: [hunk("", input?.content, cut)] };
      }
      break;
    }
    case "NotebookEdit":
      cut.add = cut.del = 0;
      info = { file, kind: "notebook", hunks: [hunk("", input?.new_source, cut)] };
      break;
    default:
      return void 0;
  }
  if (cut.add || cut.del) info.clip = cut;
  return info;
}
function bashInfo(input, resp) {
  const cmd = str(input?.command);
  if (!cmd) return void 0;
  const test = isTestCommand(cmd);
  let result = "unknown";
  if (test && !resp?.interrupted) {
    const out = typeof resp === "string" ? resp : `${str(resp?.stdout)}
${str(resp?.stderr)}
${str(resp?.output)}`;
    result = testOutcome(out);
  }
  return { test, result };
}
var SHELL_TOOLS = /* @__PURE__ */ new Set(["Bash", "PowerShell"]);
function toEvent(p, now, opts = {}) {
  if (!p || typeof p !== "object") return null;
  const sid = str(p.session_id) || "unknown";
  const cwd = safeText(str(p.cwd));
  switch (p.hook_event_name) {
    case "UserPromptSubmit": {
      if (machinePrompt(p.prompt)) return { t: now, k: "prompt", sid, cwd, sys: true };
      const ev = { t: now, k: "prompt", sid, cwd };
      const title = opts.titles === false ? void 0 : promptTitle(p.prompt);
      if (title) ev.p = title;
      return ev;
    }
    case "PostToolUse": {
      const tool = safeText(str(p.tool_name)) || "tool";
      const ev = { t: now, k: "tool", sid, cwd, tool };
      const edit = editInfo(tool, p.tool_input, p.tool_response);
      if (edit) ev.edit = edit;
      if (SHELL_TOOLS.has(tool)) {
        const bash = bashInfo(p.tool_input, p.tool_response);
        if (bash) ev.bash = bash;
      }
      return ev;
    }
    case "Stop":
      return { t: now, k: "stop", sid, cwd };
    case "StopFailure": {
      const err = str(p.error);
      const ev = { t: now, k: "stop", sid, cwd, err: /^[a-z_]{1,40}$/.test(err) ? err : "unknown" };
      const why = str(p.last_assistant_message).split(/\r?\n/).map((x) => safeText(x).trim()).find(Boolean);
      if (why) ev.why = Array.from(why).slice(0, 120).join("");
      return ev;
    }
    case "Notification": {
      const ev = { t: now, k: "notify", sid, cwd, msg: safeText(clip(p.message, 200)) };
      const nt = str(p.notification_type);
      if (nt) ev.nt = nt.slice(0, 40);
      return ev;
    }
    case "SessionEnd":
      return { t: now, k: "end", sid };
    default:
      return null;
  }
}

// src/feedback.ts
import fs2 from "node:fs";
import path4 from "node:path";
var NOTE_WAIT_MS = 30 * 60 * 1e3;
var STALE_CLAIM_MS = 60 * 1e3;
var ENDED_KEEP_MS = 7 * 24 * 60 * 60 * 1e3;
var endedDir = () => path4.join(dataDir(), "ended");
var endedFile = (sid) => path4.join(endedDir(), sid.replace(/[^\w.-]/g, "_"));
function sessionEnded(sid, now = Date.now()) {
  ensureDir(endedDir());
  fs2.writeFileSync(endedFile(sid), "");
  for (const f of fs2.readdirSync(endedDir())) {
    try {
      const file = path4.join(endedDir(), f);
      if (now - fs2.statSync(file).mtimeMs > ENDED_KEEP_MS) fs2.unlinkSync(file);
    } catch {
    }
  }
}
function sessionActive(sid) {
  fs2.rmSync(endedFile(sid), { force: true });
}
function isFor(note, cwd, sid, now) {
  if (note.sid && sid) {
    if (note.sid === sid) return true;
    if (now - note.t < NOTE_WAIT_MS && !fs2.existsSync(endedFile(note.sid))) return false;
  }
  if (!note.cwd || !cwd) return true;
  return within(cwd, note.cwd);
}
function noteFiles() {
  try {
    return fs2.readdirSync(paths.feedback()).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
}
function takeClaim(src) {
  const claim = `${src}.claim`;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs2.writeFileSync(claim, token, { flag: "wx" });
    return true;
  } catch (e) {
    if (e?.code !== "EEXIST") return false;
  }
  try {
    const old = fs2.readFileSync(claim, "utf8").replace(/[^\w-]/g, "").slice(0, 40);
    if (Date.now() - fs2.statSync(claim).mtimeMs < STALE_CLAIM_MS) return false;
    fs2.writeFileSync(`${claim}.${old || "empty"}`, "", { flag: "wx" });
    fs2.writeFileSync(claim, token);
    return true;
  } catch {
    return false;
  }
}
function removeNote(dir, f) {
  fs2.rmSync(path4.join(dir, f), { force: true });
  for (const x of fs2.readdirSync(dir)) if (x.startsWith(`${f}.claim`)) fs2.rmSync(path4.join(dir, x), { force: true });
}
function takeNotes(cwd, sid, now = Date.now()) {
  const dir = paths.feedback();
  const notes = [];
  const files = [];
  for (const f of noteFiles()) {
    const src = path4.join(dir, f);
    let note = null;
    try {
      note = parseJson(fs2.readFileSync(src, "utf8"));
    } catch {
    }
    if (note && typeof note.text === "string" && !isFor(note, cwd, sid, now)) continue;
    if (!takeClaim(src)) continue;
    let text;
    try {
      text = fs2.readFileSync(src, "utf8");
    } catch (e) {
      if (e?.code === "ENOENT") removeNote(dir, f);
      else fs2.rmSync(`${src}.claim`, { force: true });
      continue;
    }
    try {
      note = parseJson(text);
      if (!note || typeof note.text !== "string") throw new Error("not a note");
      notes.push(note);
      files.push(f);
    } catch {
      try {
        fs2.renameSync(src, `${src}.unreadable`);
      } catch {
      }
      fs2.rmSync(`${src}.claim`, { force: true });
    }
  }
  let open = true;
  const finish = (fn) => {
    if (!open) return;
    open = false;
    for (const f of files) {
      try {
        fn(f);
      } catch {
      }
    }
  };
  return {
    notes,
    done: () => finish((f) => removeNote(dir, f)),
    release: () => finish((f) => fs2.rmSync(path4.join(dir, `${f}.claim`), { force: true }))
  };
}
function formatNotes(notes) {
  const lines = notes.map((n) => `- ${n.file ? `${n.file}: ` : ""}"${n.text.replace(/\s+/g, " ").trim()}"`);
  return [
    "[Cowait] While you were working, the user reviewed your recent changes in a side panel and left these notes.",
    "Take them into account now: fix what they point out, or briefly explain why not.",
    ...lines
  ].join("\n");
}

// src/hook.ts
var LOG_CAP = 8 * 1024 * 1024;
function log(ev) {
  try {
    const file = paths.events();
    appendLine(file, JSON.stringify(ev));
    if (fs3.statSync(file).size > LOG_CAP) fs3.renameSync(file, paths.eventsPrev());
  } catch {
  }
}
function tryTo(fn) {
  try {
    fn();
  } catch {
  }
}
function hookConfig() {
  const c = readJson(paths.config(), {});
  return { relay: c.feedback !== false, titles: c.promptTitles !== false };
}
var nothing = () => ({ out: null, delivered: () => void 0, failed: () => void 0 });
function handleHook(raw, now = Date.now()) {
  const r = hookReply(raw, now);
  r.delivered();
  return r.out;
}
function hookReply(raw, now = Date.now()) {
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    return nothing();
  }
  const name = p?.hook_event_name ?? "";
  const sid = typeof p?.session_id === "string" ? p.session_id : "unknown";
  const cwd = typeof p?.cwd === "string" && p.cwd ? p.cwd : void 0;
  const config = hookConfig();
  const inSubagent = typeof p?.agent_id === "string" && p.agent_id !== "";
  const relay = config.relay && !inSubagent;
  const ev = toEvent(p, now, { titles: config.titles });
  if (!inSubagent && typeof p?.session_id === "string") {
    if (name === "SessionEnd") tryTo(() => sessionEnded(sid, now));
    else if (name === "UserPromptSubmit") tryTo(() => sessionActive(sid));
  }
  const carry = (claim, out, onFail) => ({
    out,
    delivered: () => {
      claim.done();
      log({ t: now, k: "delivered", sid, ids: claim.notes.map((n) => n.id) });
    },
    failed: () => {
      claim.release();
      onFail?.();
    }
  });
  if (name === "Stop") {
    if (relay && !p.stop_hook_active) {
      const claim = takeNotes(cwd, sid, now);
      if (claim.notes.length) return carry(claim, JSON.stringify({ decision: "block", reason: formatNotes(claim.notes) }), () => ev && log(ev));
      claim.release();
    }
    if (ev) log(ev);
    return nothing();
  }
  if (ev) log(ev);
  if (relay && (name === "PostToolUse" || name === "UserPromptSubmit")) {
    const claim = takeNotes(cwd, sid, now);
    if (claim.notes.length) return carry(claim, JSON.stringify({ hookSpecificOutput: { hookEventName: name, additionalContext: formatNotes(claim.notes) } }));
    claim.release();
  }
  return nothing();
}
function readStdin(timeoutMs) {
  return new Promise((resolve) => {
    let data = "";
    const done = () => resolve(data);
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => data += c);
    process.stdin.on("end", () => {
      clearTimeout(timer);
      done();
    });
    process.stdin.on("error", () => {
      clearTimeout(timer);
      done();
    });
  });
}
async function main() {
  if (process.env.COWAIT_INTERNAL) return;
  const raw = await readStdin(2e3);
  const reply = hookReply(raw);
  if (!reply.out) return;
  const written = await new Promise((resolve) => {
    process.stdout.on("error", () => resolve(false));
    try {
      process.stdout.write(reply.out, (err) => resolve(!err));
    } catch {
      resolve(false);
    }
  });
  if (written) reply.delivered();
  else reply.failed();
}
function runHookProcess() {
  const guard = setTimeout(() => process.exit(0), 4e3);
  main().catch(() => void 0).finally(() => {
    clearTimeout(guard);
    process.exit(0);
  });
}
var entryBundle = true;
var isEntry = entryBundle && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntry) runHookProcess();
export {
  LOG_CAP,
  handleHook,
  hookReply,
  runHookProcess
};
