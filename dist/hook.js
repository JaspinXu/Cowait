#!/usr/bin/env node
import { createRequire as __cowaitRequire } from 'node:module'; const require = __cowaitRequire(import.meta.url);

// src/exepath.ts
import fs from "node:fs";
import path from "node:path";
function blockCwdPrograms(env = process.env, platform = process.platform) {
  if (platform === "win32") env.NoDefaultCurrentDirectoryInExePath = "1";
}
blockCwdPrograms();
function onPath(name, env = process.env, platform = process.platform) {
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const exts = win && !p.extname(name) ? (env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
  for (const entry of (env.PATH ?? env.Path ?? "").split(p.delimiter)) {
    const dir = entry.replace(/^"(.*)"$/, "$1");
    if (!dir || !p.isAbsolute(dir)) continue;
    for (const ext of exts) {
      const file = p.join(dir, name + ext);
      try {
        if (win) {
          if (!fs.lstatSync(file).isDirectory()) return file;
        } else {
          if (fs.statSync(file).isFile()) {
            fs.accessSync(file, fs.constants.X_OK);
            return file;
          }
        }
      } catch {
      }
    }
  }
  return void 0;
}

// src/hook.ts
import fs5 from "node:fs";
import { pathToFileURL } from "node:url";
import path8 from "node:path";

// src/paths.ts
import os from "node:os";
import path3 from "node:path";

// src/runtime.ts
import path2 from "node:path";
import { fileURLToPath } from "node:url";
function packageRoot() {
  return path2.resolve(path2.dirname(fileURLToPath(import.meta.url)), "..");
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
  if (isCompiled()) return path3.join(os.homedir(), ".cowait");
  const root = packageRoot();
  if (!root.split(path3.sep).includes("node_modules")) return path3.join(root, "data");
  return path3.join(os.homedir(), ".cowait");
}
function normPath(p) {
  if (!p) return "";
  const fwd = p.replace(/\\/g, "/");
  const drive = /^([a-z]:)(\/.*|$)/i.exec(fwd);
  if (drive) {
    const rest = path3.posix.normalize("/" + drive[2]).replace(/\/+$/, "");
    return (drive[1] + rest).toLowerCase();
  }
  return path3.posix.normalize(fwd).replace(/\/+$/, "");
}
function within(dir, root) {
  const d = normPath(dir);
  const r = normPath(root);
  return d === r || d.startsWith(r + "/");
}
var paths = {
  events: () => path3.join(dataDir(), "events.jsonl"),
  /** The previous log, kept once the hook started a new one past its size cap. */
  eventsPrev: () => path3.join(dataDir(), "events.1.jsonl"),
  state: () => path3.join(dataDir(), "state.json"),
  config: () => path3.join(dataDir(), "config.json"),
  feedback: () => path3.join(dataDir(), "feedback"),
  decks: () => path3.join(dataDir(), "decks"),
  lock: () => path3.join(dataDir(), "panel.lock")
};

// src/fsutil.ts
import fs2 from "node:fs";
import path4 from "node:path";
function privateMode(p, kind, platform = process.platform) {
  if (platform === "win32" || !within(p, dataDir())) return void 0;
  return kind === "dir" ? 448 : 384;
}
function ensureDir(dir) {
  fs2.mkdirSync(dir, { recursive: true, mode: privateMode(dir, "dir") });
}
function parseJson(text) {
  return JSON.parse(text.charCodeAt(0) === 65279 ? text.slice(1) : text);
}
function readJson(file, fallback) {
  try {
    return parseJson(fs2.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
function readEdited(file) {
  let raw;
  try {
    raw = fs2.readFileSync(file, "utf8");
  } catch (e) {
    return { value: null, broken: e.code !== "ENOENT" };
  }
  try {
    return { value: raw.trim() ? parseJson(raw) : null, broken: false };
  } catch {
    return { value: null, broken: true };
  }
}
function pause(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
    }
  }
}
var BUSY = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var RENAME_TRIES_MS = 1e3;
function renamePatiently(from, to) {
  let waited = 0;
  let step = 10;
  for (; ; ) {
    try {
      fs2.renameSync(from, to);
      return;
    } catch (e) {
      if (!BUSY.has(e?.code) || waited >= RENAME_TRIES_MS) throw e;
      pause(step);
      waited += step;
      step = Math.min(step * 2, 200);
    }
  }
}
function existingMode(file) {
  if (process.platform === "win32") return void 0;
  try {
    return fs2.statSync(file).mode & 511;
  } catch {
    return void 0;
  }
}
function writeJsonAtomic(file, data, pretty = false, opts = {}) {
  ensureDir(path4.dirname(file));
  const body2 = pretty ? JSON.stringify(data, null, 2) + "\n" : JSON.stringify(data);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    const fd = fs2.openSync(tmp, "w", privateMode(file, "file"));
    try {
      const keep = existingMode(file);
      if (keep !== void 0) fs2.fchmodSync(fd, keep);
      fs2.writeFileSync(fd, body2);
      fs2.fsyncSync(fd);
    } finally {
      fs2.closeSync(fd);
    }
    if (opts.backup) {
      try {
        fs2.copyFileSync(file, opts.backup);
      } catch {
      }
    }
    renamePatiently(tmp, file);
  } catch (e) {
    try {
      fs2.unlinkSync(tmp);
    } catch {
    }
    throw e;
  }
}
function appendLine(file, line) {
  ensureDir(path4.dirname(file));
  fs2.appendFileSync(file, line + "\n", { mode: privateMode(file, "file") });
}

// src/agents.ts
import path5 from "node:path";
var AGENT_IDS = ["claude", "codex", "antigravity", "gemini", "qwen"];
var AGENTS = {
  claude: { name: "Claude", product: "Claude Code" },
  codex: { name: "Codex", product: "Codex" },
  antigravity: { name: "Antigravity", product: "Antigravity" },
  gemini: { name: "Gemini", product: "Gemini CLI" },
  qwen: { name: "Qwen", product: "Qwen Code" }
};
var AGENT_FLAG = "--agent=";
function agentFromArgs(args) {
  const id = args.find((a) => a.startsWith(AGENT_FLAG))?.slice(AGENT_FLAG.length);
  return AGENT_IDS.find((a) => a === id) ?? "claude";
}
var str = (v) => typeof v === "string" ? v : "";
var obj = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
function absolute(file, cwd) {
  if (!file || path5.isAbsolute(file) || /^[a-z]:[\\/]/i.test(file) || !cwd) return file;
  return path5.join(cwd, file);
}
var MAX_PATCH_FILES = 40;
function parsePatch(patch, cwd = "") {
  const out = [];
  let file = "";
  let added = null;
  let edits = null;
  const flush = () => {
    if (file && added) out.push({ tool_name: "Write", tool_input: { file_path: file, content: added.join("\n") }, tool_response: { type: "create" } });
    else if (file && edits) {
      const changed = edits.map((e) => ({ old_string: e.old.join("\n"), new_string: e.new.join("\n") })).filter((e) => e.old_string !== e.new_string);
      if (changed.length === 1) out.push({ tool_name: "Edit", tool_input: { file_path: file, ...changed[0] } });
      else if (changed.length) out.push({ tool_name: "MultiEdit", tool_input: { file_path: file, edits: changed } });
    }
    file = "";
    added = null;
    edits = null;
  };
  for (const raw of patch.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const head = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    if (head) {
      const name = absolute(head[2].trim(), cwd);
      if (head[1] === "Move to") {
        if (file) file = name;
        continue;
      }
      flush();
      if (head[1] === "Add File") [file, added] = [name, []];
      else if (head[1] === "Update File") [file, edits] = [name, []];
      continue;
    }
    if (/^\*\*\* (Begin|End) Patch/.test(line)) {
      flush();
      continue;
    }
    if (added) {
      if (line.startsWith("+")) added.push(line.slice(1));
      continue;
    }
    if (!edits) continue;
    const list = edits;
    if (line.startsWith("@@")) {
      list.push({ old: [], new: [] });
      continue;
    }
    if (line.startsWith("*** End of File")) continue;
    if (!list.length) list.push({ old: [], new: [] });
    const cur = list[list.length - 1];
    if (line.startsWith("-")) cur.old.push(line.slice(1));
    else if (line.startsWith("+")) cur.new.push(line.slice(1));
    else if (line.startsWith(" ") || line === "") {
      cur.old.push(line.slice(1));
      cur.new.push(line.slice(1));
    }
  }
  flush();
  return out.slice(0, MAX_PATCH_FILES);
}
var failedText = (r) => typeof r === "string" && /^\s*(?:Exit code: (?!0\b)-?\d+|apply_patch verification failed|error[:\s])/i.test(r);
function fromCodex(p) {
  if (p.hook_event_name === "PermissionRequest") return asksPermission(p, "codex", str(p.tool_name));
  if (p.hook_event_name === "PostToolUse" && p.tool_name === "apply_patch")
    return { ...p, tool_response: void 0, edits: failedText(p.tool_response) ? [] : parsePatch(str(p.tool_input?.command), str(p.cwd)) };
  return p;
}
function asksPermission(p, agent, tool) {
  return { ...p, hook_event_name: "Notification", notification_type: "permission_prompt", message: `${AGENTS[agent].name} needs your permission to use ${tool || "a tool"}` };
}
function readUnified(diff) {
  const out = [];
  for (const line of diff.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) out.push({ oldStart: Number(h[1]), newStart: Number(h[2]), lines: [] });
    else if (out.length && /^[ +-]/.test(line)) out[out.length - 1].lines.push(line.endsWith("\r") ? line.slice(0, -1) : line);
  }
  return out.filter((h) => h.lines.length);
}
function contentText(c) {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((x) => typeof x === "string" ? x : str(x?.text)).join("\n");
  return str(obj(c).text);
}
function fromGeminiTool(p) {
  const input = obj(p.tool_input);
  const resp = obj(p.tool_response);
  const base = { ...p, hook_event_name: "PostToolUse", edits: void 0 };
  switch (p.tool_name) {
    case "run_shell_command":
      return { ...base, tool_name: "Bash", tool_response: { output: contentText(resp.llmContent) } };
    case "write_file":
    case "replace":
    case "edit": {
      if (resp.error) return { ...base, tool_response: void 0, edits: [] };
      const shown = obj(resp.returnDisplay);
      const file = absolute(str(input.file_path) || str(shown.filePath), str(p.cwd));
      const created = shown.isNewFile === true || p.tool_name !== "write_file" && !str(input.old_string) && !!str(input.new_string) && !str(shown.originalContent);
      const patch = typeof shown.fileDiff === "string" ? readUnified(shown.fileDiff) : [];
      const tool_response = { type: created ? "create" : "update", structuredPatch: patch };
      if (p.tool_name === "write_file" || created)
        return { ...base, tool_response: void 0, edits: [{ tool_name: "Write", tool_input: { file_path: file, content: str(input.content) || str(input.new_string) }, tool_response }] };
      return { ...base, tool_response: void 0, edits: [{ tool_name: "Edit", tool_input: { file_path: file, old_string: str(input.old_string), new_string: str(input.new_string) }, tool_response }] };
    }
    default:
      return base;
  }
}
function fromGemini(p) {
  switch (p.hook_event_name) {
    case "BeforeAgent":
      return { ...p, hook_event_name: str(p.prompt).startsWith("[Cowait] ") ? "BetweenSteps" : "UserPromptSubmit" };
    case "AfterTool":
      return fromGeminiTool(p);
    case "AfterAgent":
      return { ...p, hook_event_name: "Stop" };
    case "Notification":
      return p.notification_type === "ToolPermission" ? asksPermission(p, "gemini", str(obj(p.details).tool_name) || str(obj(p.details).title)) : null;
    default:
      return p;
  }
}
function fromQwen(p) {
  if (p.hook_event_name === "PostToolUse") return fromGeminiTool(p);
  return p.hook_event_name === "PostToolUseFailure" && p.tool_name === "run_shell_command" ? { ...p, tool_name: "Bash" } : p;
}
function fromAntigravity(p, phase) {
  const id = str(p.conversationId);
  const root = str(p.rootConversationId) || id;
  const cwd = str(p.cwd) || (Array.isArray(p.workspacePaths) ? str(p.workspacePaths[0]) : "");
  const inSubagent = root !== id;
  const base = { hook_event_name: "", session_id: root || void 0, cwd, ...inSubagent ? { agent_id: id } : {} };
  switch (p.hookEventName) {
    case "PreInvocation": {
      if (inSubagent) return null;
      const fresh = phase === void 0 || phase === "idle" || phase === "busy" && p.invocationNum === 0;
      return fresh ? { ...base, hook_event_name: "UserPromptSubmit", prompt: str(p.lastUserInput) } : { ...base, hook_event_name: "BetweenSteps" };
    }
    case "PostToolUse": {
      const args = obj(obj(p.toolCall).args);
      const name = str(obj(p.toolCall).name);
      const done = { ...base, hook_event_name: "PostToolUse", tool_name: name };
      const file = absolute(str(args.Path), cwd);
      if (name === "run_command") return { ...done, tool_name: "Bash", tool_input: { command: str(args.CommandLine) }, tool_response: { output: str(p.result) || str(p.error) } };
      if (name !== "write_file" && name !== "edit_file") return done;
      if (str(p.error)) return { ...done, edits: [] };
      if (name === "edit_file") return { ...done, edits: [{ tool_name: "Edit", tool_input: { file_path: file, old_string: str(args.Target), new_string: str(args.Replacement) } }] };
      if (args.Append === true) return { ...done, edits: [{ tool_name: "Edit", tool_input: { file_path: file, old_string: "", new_string: str(args.Content) } }] };
      return { ...done, edits: [{ tool_name: "Write", tool_input: { file_path: file, content: str(args.Content) } }] };
    }
    case "Stop":
      if (inSubagent) return null;
      if (p.terminationReason === "ERROR") return { ...base, hook_event_name: "StopFailure", error: "unknown", last_assistant_message: str(p.error) };
      return { ...base, hook_event_name: "Stop", stop_hook_active: p.continuationActive === true };
    default:
      return null;
  }
}
function readPayload(agent, p, phase) {
  if (!p || typeof p !== "object") return null;
  if (agent === "codex") return fromCodex(p);
  if (agent === "gemini") return fromGemini(p);
  if (agent === "qwen") return fromQwen(p);
  if (agent === "antigravity") return fromAntigravity(p, phase);
  return p;
}
var conversationOf = (p) => str(p?.session_id) || str(p?.rootConversationId) || str(p?.conversationId);
function takesNotes(agent, event) {
  if (event === "UserPromptSubmit") return true;
  return agent === "antigravity" ? event === "BetweenSteps" : event === "PostToolUse" || event === "PostToolUseFailure";
}
function noteReply(agent, event, text) {
  if (event === "Stop") {
    if (agent === "antigravity") return JSON.stringify({ decision: "continue", reason: text });
    return JSON.stringify({ decision: agent === "gemini" ? "deny" : "block", reason: text });
  }
  if (agent === "antigravity") return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
  const own = agent === "gemini" ? event === "UserPromptSubmit" ? "BeforeAgent" : "AfterTool" : event;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: own, additionalContext: text } });
}
function quietReply(agent, event) {
  if (agent !== "antigravity") return null;
  return event === "Stop" ? '{"decision":"stop"}' : "{}";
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
    else if (w[0] === "timeout") {
      w.shift();
      while (w.length && (w[0].startsWith("-") || /^\d+(\.\d+)?[smhd]?$/.test(w[0]))) w.shift();
    } else if (RUN_WRAPPERS.has(w[0]) && w[1] === "run") w.splice(0, 2);
    else if ((w[0] === "pnpm" || w[0] === "yarn") && (w[1] === "exec" || w[1] === "dlx")) w.splice(0, 2);
    else if (w[0] === "bundle" && w[1] === "exec") w.splice(0, 2);
    else if (PYTHON.test(w[0]) && w[1] === "-m") w.splice(0, 2);
    else break;
  }
  if (!w.length) return false;
  const cmd = w[0].split(/[\\/]/).pop().replace(/\.(cmd|exe|bat)$/i, "");
  const args = w.slice(1).filter((a) => !a.startsWith("-"));
  if (RUNNERS.has(cmd)) return true;
  if (cmd === "node") {
    const args2 = w.slice(1);
    const script = args2.findIndex((a) => !a.startsWith("-"));
    return (script === -1 ? args2 : args2.slice(0, script)).includes("--test");
  }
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
function onlyTests(command) {
  const parts = command.split(/&&|\|\||;|\||\n/).filter((x) => x.trim() && !/^\s*cd\s/.test(x));
  return parts.length > 0 && parts.every(segmentIsTest);
}
var FAIL_COUNT = String.raw`[1-9]\d*\s+(?:tests?\s+)?(?:failed|failing|failures?|errors?)\b`;
var PASS_COUNT = String.raw`\d+\s+(?:passed|passing)\b`;
var FAIL_PATTERNS = [
  // A line that starts with counts: `1 failing`, `3 examples, 1 failure`, `== 1 error in 0.5s ==`,
  // ` Tests  1 failed | 4 passed`, `web:test: 1 failing` (a monorepo runner's prefix).
  new RegExp(String.raw`^[\s=]*(?:\S*test\S*:\s+)?(?:(?:tests?|errors?|test files|(?:test )?suites):?\s+)?(?:\d+\s+[a-z ]+[,;|]\s*)*${FAIL_COUNT}`, "im"),
  // Failures counted next to passes, wherever on the line.
  new RegExp(`${PASS_COUNT}[^\\n]*[,;|(]\\s*${FAIL_COUNT}|${FAIL_COUNT}\\s*[,;|][^\\n]*${PASS_COUNT}`, "i"),
  /^\s*FAIL\b/m,
  /^--- FAIL/m,
  /test result: FAILED/,
  // TAP (node --test-reporter=tap, vitest/mocha --reporter tap)
  /^\s*not ok\b/m,
  // mocha: a file that throws while loading prints no summary line
  /Exception during run:/,
  // node --test-reporter=dot (no counts, only a "Failed tests:" section)
  /^Failed tests:/m,
  /\bFAILED\s*\((failures|errors)=/,
  /^FAILED\b/m,
  /Tests?:\s+[^\n]*\b[1-9]\d* failed/i,
  /BUILD FAILURE/,
  // node --test: `ℹ fail 1` (spec reporter) or `# fail 1` (TAP, when the output is piped).
  /^\s*[ℹ#]\s*fail\s+[1-9]\d*\s*$/m,
  // bun test: ` 1 fail`
  /^\s*[1-9]\d*\s+fail\s*$/m
];
var PASS_PATTERNS = [
  /\b[1-9]\d*\s+(passed|passing)\b/i,
  /test result: ok\b/,
  /^ok\s+\S+/m,
  /^\s*PASS\b/m,
  /^OK(\s*\(|\s*$)/m,
  /\ball tests passed\b/i,
  /BUILD SUCCESS/,
  /Tests?:\s+[1-9]\d* passed/i,
  // pytest -qq: only the progress line, `..s.  [100%]`
  /^[.sx]*\.[.sx]*\s+\[100%\]\s*$/m,
  /^\s*[ℹ#]\s*pass\s+[1-9]\d*\s*$/m,
  /^\s*[1-9]\d*\s+pass\s*$/m
];
var ANY_FAIL_COUNT = new RegExp(String.raw`\b${FAIL_COUNT}`, "i");
function testOutcome(text) {
  if (!text) return "unknown";
  const output = text.replace(/\x1b\[[\d;]*m/g, "");
  if (FAIL_PATTERNS.some((r) => r.test(output))) return "fail";
  const ran = /^Ran (\d+) tests? in/m.exec(output);
  if (ran) {
    const skipped = /^OK \(skipped=(\d+)\)/m.exec(output);
    if (ran[1] === "0" || skipped && skipped[1] === ran[1]) return "unknown";
  }
  if (PASS_PATTERNS.some((r) => r.test(output))) return "pass";
  return ANY_FAIL_COUNT.test(output) ? "fail" : "unknown";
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
  const str3 = typeof s === "string" ? s : "";
  return str3.length > max ? str3.slice(0, max) + "\n\u2026" : str3;
}
var lineCount = (s) => s ? s.split("\n").length : 0;
function body(s, max = MAX_TEXT) {
  const full = str2(s);
  if (full.length <= max) return { text: safeText(full, true), cut: 0 };
  const end = full.lastIndexOf("\n", max);
  const kept = end > 0 ? full.slice(0, end) : full.slice(0, max) + "\u2026";
  return { text: safeText(kept, true), cut: lineCount(full) - lineCount(kept) };
}
function str2(v) {
  return typeof v === "string" ? v : "";
}
var TITLE_MAX = 60;
var MACHINE = /^\s*<(agent-message|task-notification|cross-session-message|teammate-message)[\s>]/;
function machinePrompt(prompt) {
  return MACHINE.test(str2(prompt));
}
function promptTitle(prompt) {
  const line = str2(prompt).split(/\r?\n/).map((x) => safeText(x).replace(/\s+/g, " ").trim()).find(Boolean);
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
  const file = safeText(str2(input?.file_path) || str2(input?.notebook_path) || str2(resp?.filePath));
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
          cut.del += lineCount(str2(e?.old_string));
          cut.add += lineCount(str2(e?.new_string));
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
  const cmd = str2(input?.command);
  if (!cmd) return void 0;
  const test = isTestCommand(cmd);
  let result = "unknown";
  if (test && !resp?.interrupted) {
    const out = typeof resp === "string" ? resp : `${str2(resp?.stdout)}
${str2(resp?.stderr)}
${str2(resp?.output)}`;
    result = testOutcome(out);
  }
  return { test, result };
}
var SHELL_TOOLS = /* @__PURE__ */ new Set(["Bash", "PowerShell"]);
function toEvent(p, now, opts = {}) {
  if (!p || typeof p !== "object") return null;
  const sid = str2(p.session_id) || "unknown";
  const cwd = safeText(str2(p.cwd));
  switch (p.hook_event_name) {
    case "UserPromptSubmit": {
      if (machinePrompt(p.prompt)) return { t: now, k: "prompt", sid, cwd, sys: true };
      const ev = { t: now, k: "prompt", sid, cwd };
      const title = opts.titles === false ? void 0 : promptTitle(p.prompt);
      if (title) ev.p = title;
      return ev;
    }
    case "PostToolUse": {
      const tool = safeText(str2(p.tool_name)) || "tool";
      const ev = { t: now, k: "tool", sid, cwd, tool };
      const parts = Array.isArray(p.edits) ? p.edits.map((e) => editInfo(str2(e?.tool_name), e?.tool_input, e?.tool_response)).filter((e) => e !== void 0) : [];
      const edit = parts.length === 1 ? parts[0] : editInfo(tool, p.tool_input, p.tool_response);
      if (parts.length > 1) ev.edits = parts;
      else if (edit) ev.edit = edit;
      if (SHELL_TOOLS.has(tool)) {
        const bash = bashInfo(p.tool_input, p.tool_response);
        if (bash) ev.bash = bash;
      }
      return ev;
    }
    // The tool failed. An edit that failed changed nothing; a command may have changed files before
    // it did (the hook looks), and failing tests come this way: they exit with 1.
    case "PostToolUseFailure": {
      const tool = safeText(str2(p.tool_name)) || "tool";
      const ev = { t: now, k: "tool", sid, cwd, tool };
      const bash = SHELL_TOOLS.has(tool) ? bashInfo(p.tool_input, { output: str2(p.error), interrupted: p.is_interrupt === true }) : void 0;
      if (bash) ev.bash = bash;
      if (bash?.test && !p.is_interrupt && /^Exit code [1-9]/.test(str2(p.error)) && !/^Command timed out/m.test(str2(p.error)) && onlyTests(str2(p.tool_input?.command))) bash.result = "fail";
      return ev;
    }
    case "Stop":
      return { t: now, k: "stop", sid, cwd };
    case "StopFailure": {
      const err = str2(p.error);
      const ev = { t: now, k: "stop", sid, cwd, err: /^[a-z_]{1,40}$/.test(err) ? err : "unknown" };
      const why = str2(p.last_assistant_message).split(/\r?\n/).map((x) => safeText(x).trim()).find(Boolean);
      if (why) ev.why = Array.from(why).slice(0, 120).join("");
      return ev;
    }
    case "Notification": {
      const ev = { t: now, k: "notify", sid, cwd, msg: safeText(clip(p.message, 200)) };
      const nt = str2(p.notification_type);
      if (nt) ev.nt = nt.slice(0, 40);
      return ev;
    }
    case "SessionEnd":
      return { t: now, k: "end", sid };
    default:
      return null;
  }
}

// src/shelledits.ts
import fs3 from "node:fs";
import path6 from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
var MAX_SHELL_FILES = 40;
var SLACK_MS = 1500;
var GIT_TIMEOUT_MS = 2500;
var GIT_BUDGET_MS = 3200;
var SLOW_WINDOW_MS = 36e5;
var MAX_NESTED = 3;
var MAX_STATUS = 2e3;
var MAX_NEW_BYTES = 256 * 1024;
var READERS = new Set(
  [
    "ls",
    "dir",
    "cat",
    "type",
    "head",
    "tail",
    "less",
    "more",
    "grep",
    "egrep",
    "fgrep",
    "rg",
    "ag",
    "ack",
    "fd",
    "wc",
    "echo",
    "printf",
    "pwd",
    "cd",
    "pushd",
    "popd",
    "which",
    "where",
    "whoami",
    "hostname",
    "date",
    "env",
    "printenv",
    "tree",
    "stat",
    "file",
    "du",
    "df",
    "sort",
    "uniq",
    "cut",
    "tr",
    "jq",
    "diff",
    "cmp",
    "sleep",
    "true",
    "false",
    "test",
    "[",
    "basename",
    "dirname",
    "realpath",
    "readlink",
    "nl",
    "column",
    "od",
    "xxd",
    "hexdump",
    "md5sum",
    "sha1sum",
    "sha256sum",
    "ps",
    "tasklist",
    "uname",
    "id",
    "exit",
    "sed",
    "find",
    "git",
    // PowerShell (not ForEach-Object / %: `% Delete` calls a method on every file)
    "get-childitem",
    "gci",
    "get-content",
    "gc",
    "select-string",
    "sls",
    "test-path",
    "get-item",
    "gi",
    "get-location",
    "gl",
    "write-output",
    "write-host",
    "measure-object",
    "select-object",
    "where-object",
    "sort-object",
    "format-table",
    "format-list",
    "out-string",
    "resolve-path",
    "get-command",
    "gcm",
    "get-process",
    "gps",
    "get-date",
    "set-location",
    "sl",
    "get-filehash",
    "get-itemproperty",
    "split-path",
    "join-path",
    "out-null",
    "out-host",
    "?"
  ].map((x) => x.toLowerCase())
);
var GIT_READERS = /* @__PURE__ */ new Set(["status", "log", "diff", "show", "rev-parse", "ls-files", "ls-tree", "blame", "grep", "describe", "shortlog", "reflog", "remote", "fetch", "branch", "tag", "cat-file", "rev-list", "merge-base", "config", "help", "version", "whatchanged"]);
var PLAIN_SED = /^(['"]?)(?:(?:(?:\d+|\$)(?:,(?:\d+|\$))?|\/[^/\\]*\/)?[pdq=]|s\/(?:[^/\\]|\\.)*\/(?:[^/\\]|\\.)*\/[gpI\d]*)\1$/;
var operands = (args) => args.filter((w) => !w.startsWith("-"));
var WRITES_WITH = {
  fd: (args) => args.some((w) => /^-[a-z]*x|^--exec/i.test(w)),
  // -x, -X: a command for every file found
  git: (args) => {
    const sub = operands(args)[0] ?? "";
    if (!GIT_READERS.has(sub) || args.some((w) => w.startsWith("--output"))) return true;
    if (sub === "config" && args.some((w) => w === "-f" || w === "--file" || w.startsWith("--file="))) return true;
    return false;
  },
  // `w out.txt`, `s/a/b/w out.txt` and GNU's `e` hide in the script itself: only the plain forms are sure to read.
  sed: (args) => args.some((w) => w.startsWith("-") && !/^-[nEru]+$/.test(w)) || !PLAIN_SED.test(operands(args)[0] ?? ""),
  find: (args) => args.some((w) => /^-(delete|exec|execdir|ok|fprint|fls)/.test(w)),
  sort: (args) => args.some((w) => /^-[a-z]*o|^--output/i.test(w)),
  tree: (args) => args.includes("-o"),
  uniq: (args) => operands(args).length > 1,
  // uniq IN OUT
  xxd: (args) => operands(args).length > 1
  // xxd IN OUT
};
var HARMLESS_REDIRECT = /\d?>\s*(?:&\s*\d|\/dev\/null|\$null|nul\b)/gi;
function readOnlyCommand(command) {
  const cmd = command.replace(HARMLESS_REDIRECT, " ");
  if (!cmd.trim() || /[>`{]|\$\(/.test(cmd)) return false;
  for (const part of cmd.split(/&&|\|\||[;|&\n]/)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    while (words.length && /^(?:\w+=.*|command|time|env|-i|--ignore-environment)$/.test(words[0])) words.shift();
    if (!words.length) continue;
    const [w0, ...rest] = words;
    const name = w0.toLowerCase().replace(/^.*[\\/]/, "").replace(/\.exe$/, "");
    if (!READERS.has(name) || WRITES_WITH[name]?.(rest)) return false;
  }
  return true;
}
function gitRoot(dir) {
  let d = path6.resolve(dir);
  for (; ; ) {
    if (fs3.existsSync(path6.join(d, ".git"))) return d;
    const up = path6.dirname(d);
    if (up === d) return null;
    d = up;
  }
}
function gitCommand() {
  if (process.platform !== "win32") return "git";
  const exe = onPath("git");
  return exe && /\.(exe|com)$/i.test(exe) ? exe : null;
}
function parseStatus(out) {
  const list = [];
  for (const e of out.split("\0")) {
    if (e.length < 4) continue;
    const xy = e.slice(0, 2);
    if (xy.includes("D")) continue;
    list.push({ rel: e.slice(3), untracked: xy === "??" });
  }
  return list;
}
var unquote = (p) => p.replace(/\\(["\\])/g, "$1");
function diffPath(line) {
  let p = line.slice(4).trim();
  if (p.startsWith('"') && p.endsWith('"')) p = unquote(p.slice(1, -1));
  return p.replace(/^b\//, "");
}
function parseDiff(out, bases = /* @__PURE__ */ new Map()) {
  const files = /* @__PURE__ */ new Map();
  let hunks = null;
  let cur = null;
  let base = "";
  const add = (file, what) => {
    files.set(file, what);
    if (base) bases.set(file, base);
  };
  for (const raw of out.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("diff --git ")) {
      hunks = null;
      cur = null;
      base = "";
      continue;
    }
    const index = !hunks && /^index ([0-9a-f]+)\.\./.exec(line);
    if (index) {
      base = /^0+$/.test(index[1]) ? "" : index[1].slice(0, 12);
      continue;
    }
    const bin = /^Binary files (?:"?a\/.*|\/dev\/null) and "?b\/(.*?)"? differ$/.exec(line);
    if (bin && !hunks) {
      add(unquote(bin[1]), "binary");
      continue;
    }
    if (!cur && line.startsWith("+++ ")) {
      if (line.startsWith("+++ /dev/null")) continue;
      hunks = [];
      add(diffPath(line), hunks);
      continue;
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h && hunks) {
      cur = { oldStart: Number(h[1]), newStart: Number(h[2]), lines: [] };
      hunks.push(cur);
      continue;
    }
    if (cur && /^[ +\-\\]/.test(line)) cur.lines.push(line);
  }
  return files;
}
var SNIFF_BYTES = 8192;
function looksBinary(buf) {
  if (buf.includes(0)) return true;
  const text = new TextDecoder("utf-8").decode(buf, { stream: true });
  let chars = 0;
  let bad = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    chars++;
    if (c === 65533 || c === 127 || c < 32 && c !== 9 && c !== 10 && c !== 13) bad++;
  }
  return bad > chars * 0.3;
}
function headIsBinary(file) {
  let fd;
  try {
    fd = fs3.openSync(file, "r");
    const buf = Buffer.alloc(SNIFF_BYTES);
    return looksBinary(buf.subarray(0, fs3.readSync(fd, buf, 0, buf.length, 0)));
  } catch {
    return false;
  } finally {
    if (fd !== void 0) fs3.closeSync(fd);
  }
}
function slowMarker(root) {
  return path6.join(dataDir(), "slowgit", createHash("sha1").update(path6.resolve(root).toLowerCase()).digest("hex").slice(0, 16));
}
function recentTimeouts(root, now) {
  const times = readJson(slowMarker(root), []);
  return Array.isArray(times) ? times.filter((t) => typeof t === "number" && now - t < SLOW_WINDOW_MS) : [];
}
var isSlow = (root, now) => recentTimeouts(root, now).length >= 2;
function recordTimeout(root, now) {
  try {
    writeJsonAtomic(slowMarker(root), [...recentTimeouts(root, now), now]);
  } catch {
  }
}
function shellEdits(cwd, durationMs, now, command = "", timeoutMs = GIT_TIMEOUT_MS) {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) return null;
  if (readOnlyCommand(command)) return [];
  const root = gitRoot(cwd);
  const git = root && gitCommand();
  if (!root || !git) return null;
  const ctx = { git, since: now - durationMs - SLACK_MS, now, timeoutMs, end: Date.now() + Math.max(GIT_BUDGET_MS, timeoutMs) };
  const found = editsIn(ctx, root, MAX_NESTED);
  return found && found.slice(0, MAX_SHELL_FILES);
}
function plainRepo(dir) {
  try {
    const gitDir = path6.join(dir, ".git");
    if (!fs3.lstatSync(gitDir).isDirectory()) return false;
    return !/fsmonitor|filter|include|worktree\s*=|worktreeconfig/i.test(fs3.readFileSync(path6.join(gitDir, "config"), "utf8"));
  } catch {
    return false;
  }
}
function editsIn(ctx, root, nestedMax, inner = false) {
  if (isSlow(root, ctx.now)) return null;
  const run = (args) => spawnSync(ctx.git, ["-c", "core.quotepath=off", ...inner ? ["-c", "core.fsmonitor=false"] : [], ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: Math.max(1, Math.min(ctx.timeoutMs, ctx.end - Date.now())),
    windowsHide: true,
    maxBuffer: 16 << 20,
    // Never take index.lock: Claude may be running git at the same moment.
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" }
  });
  if (ctx.end - Date.now() < 100) return null;
  const st = run(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]);
  if (st.error || st.signal) {
    recordTimeout(root, ctx.now);
    return null;
  }
  if (st.status !== 0 || typeof st.stdout !== "string") return null;
  const changed = [];
  const nested = [];
  for (const s of parseStatus(st.stdout).slice(0, MAX_STATUS)) {
    if (Date.now() > ctx.end) break;
    if (s.untracked && s.rel.endsWith("/")) {
      if (nested.length < nestedMax && plainRepo(path6.join(root, s.rel))) nested.push(path6.join(root, s.rel));
      continue;
    }
    try {
      const m = fs3.lstatSync(path6.join(root, s.rel));
      if (m.isFile() && m.mtimeMs >= ctx.since && m.mtimeMs <= ctx.now + SLACK_MS) changed.push({ ...s, mtime: m.mtimeMs, size: m.size });
    } catch {
    }
  }
  changed.sort((a, b) => b.mtime - a.mtime);
  const shown = changed.slice(0, MAX_SHELL_FILES);
  const tracked = shown.filter((c) => !c.untracked);
  let diffs = /* @__PURE__ */ new Map();
  const bases = /* @__PURE__ */ new Map();
  const tooLarge = /* @__PURE__ */ new Set();
  let noHead = false;
  if (tracked.length) {
    const diff = (files) => run(["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--full-index", "--src-prefix=a/", "--dst-prefix=b/", "-U3", "HEAD", "--", ...files.map((c) => c.rel)]);
    let d = diff(tracked);
    if (overflowed(d)) {
      for (const c of tracked) if (c.size > MAX_NEW_BYTES) tooLarge.add(c.rel);
      const rest = tracked.filter((c) => !tooLarge.has(c.rel));
      if (tooLarge.size > 0 && rest.length > 0) d = diff(rest);
      if (!tooLarge.size || !rest.length || overflowed(d)) {
        for (const c of rest) tooLarge.add(c.rel);
        d = { ...d, status: 0, stdout: "", error: void 0, signal: null };
      }
    }
    if (d.status === 0 && typeof d.stdout === "string") diffs = parseDiff(d.stdout, bases);
    else if (!d.error && !d.signal && run(["rev-parse", "--verify", "--quiet", "HEAD"]).status === 1) noHead = true;
    else diffs = null;
  }
  const edits = [];
  for (const c of shown) {
    const info = c.untracked || noHead ? newFileEdit(root, c) : tooLarge.has(c.rel) ? { ...cardBase(root, c), noText: "large" } : diffs ? changedFileEdit(root, c, diffs.get(c.rel), bases.get(c.rel)) : null;
    if (info) edits.push(info);
  }
  for (const dir of nested) {
    if (edits.length >= MAX_SHELL_FILES) break;
    edits.push(...editsIn(ctx, dir, 0, true) ?? []);
  }
  return edits;
}
var overflowed = (r) => r.error?.code === "ENOBUFS";
var cardBase = (root, c) => ({ file: safeText(path6.join(root, c.rel)), kind: "shell", mtime: Math.floor(c.mtime) });
function newFileEdit(root, c) {
  const base = { ...cardBase(root, c), created: true };
  if (c.size > MAX_NEW_BYTES) return { ...base, noText: "large" };
  let buf;
  try {
    buf = fs3.readFileSync(path6.join(root, c.rel));
  } catch {
    return null;
  }
  if (looksBinary(buf.subarray(0, SNIFF_BYTES))) return { ...base, noText: "binary" };
  const lines = buf.toString("utf8").split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return withPatch(base, [{ oldStart: 0, newStart: 1, lines: lines.map((l) => "+" + l) }]);
}
function changedFileEdit(root, c, hunks, against) {
  const base = { ...cardBase(root, c), ...against ? { base: against } : {} };
  if (hunks === "binary" || hunks?.length && headIsBinary(path6.join(root, c.rel))) return { ...base, noText: "binary" };
  return hunks?.length ? withPatch(base, hunks) : null;
}
function withPatch(base, hunks) {
  const cut = { add: 0, del: 0 };
  const info = { ...base, patch: readPatch({ structuredPatch: hunks }, cut) };
  if (cut.add || cut.del) info.clip = cut;
  return info;
}

// src/feedback.ts
import fs4 from "node:fs";
import path7 from "node:path";
var NOTE_WAIT_MS = 30 * 60 * 1e3;
var STALE_CLAIM_MS = 60 * 1e3;
var ENDED_KEEP_MS = 7 * 24 * 60 * 60 * 1e3;
var endedDir = () => path7.join(dataDir(), "ended");
var endedFile = (sid) => path7.join(endedDir(), sid.replace(/[^\w.-]/g, "_").slice(0, 120));
function sessionEnded(sid, now = Date.now()) {
  ensureDir(endedDir());
  fs4.writeFileSync(endedFile(sid), "");
  for (const f of fs4.readdirSync(endedDir())) {
    try {
      const file = path7.join(endedDir(), f);
      if (now - fs4.statSync(file).mtimeMs > ENDED_KEEP_MS) fs4.unlinkSync(file);
    } catch {
    }
  }
}
function sessionActive(sid) {
  fs4.rmSync(endedFile(sid), { force: true });
}
function isFor(note, cwd, sid, now) {
  if (note.sid && sid) {
    if (note.sid === sid) return true;
    if (now - note.t < NOTE_WAIT_MS && !fs4.existsSync(endedFile(note.sid))) return false;
  }
  if (!note.cwd || !cwd) return true;
  return within(cwd, note.cwd);
}
function noteFiles() {
  try {
    return fs4.readdirSync(paths.feedback()).filter((f) => f.endsWith(".json")).sort();
  } catch {
    return [];
  }
}
function takeClaim(src) {
  const claim = `${src}.claim`;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs4.writeFileSync(claim, token, { flag: "wx" });
    return true;
  } catch (e) {
    if (e?.code !== "EEXIST") return false;
  }
  try {
    const old = fs4.readFileSync(claim, "utf8").replace(/[^\w-]/g, "").slice(0, 40);
    if (Date.now() - fs4.statSync(claim).mtimeMs < STALE_CLAIM_MS) return false;
    fs4.writeFileSync(`${claim}.${old || "empty"}`, "", { flag: "wx" });
    fs4.writeFileSync(claim, token);
    return true;
  } catch {
    return false;
  }
}
function removeNote(dir, f) {
  fs4.rmSync(path7.join(dir, f), { force: true });
  for (const x of fs4.readdirSync(dir)) if (x.startsWith(`${f}.claim`)) fs4.rmSync(path7.join(dir, x), { force: true });
}
function takeNotes(cwd, sid, now = Date.now()) {
  const dir = paths.feedback();
  const notes = [];
  const files = [];
  for (const f of noteFiles()) {
    const src = path7.join(dir, f);
    let note = null;
    try {
      note = parseJson(fs4.readFileSync(src, "utf8"));
    } catch {
    }
    if (note && typeof note.text === "string" && !isFor(note, cwd, sid, now)) continue;
    if (!takeClaim(src)) continue;
    let text;
    try {
      text = fs4.readFileSync(src, "utf8");
    } catch (e) {
      if (e?.code === "ENOENT") removeNote(dir, f);
      else fs4.rmSync(`${src}.claim`, { force: true });
      continue;
    }
    try {
      note = parseJson(text);
      if (!note || typeof note.text !== "string") throw new Error("not a note");
      if (!isFor(note, cwd, sid, now)) {
        fs4.rmSync(`${src}.claim`, { force: true });
        continue;
      }
      notes.push(note);
      files.push(f);
    } catch {
      try {
        fs4.renameSync(src, `${src}.unreadable`);
      } catch {
      }
      fs4.rmSync(`${src}.claim`, { force: true });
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
    release: () => finish((f) => fs4.rmSync(path7.join(dir, `${f}.claim`), { force: true }))
  };
}
function formatNotes(notes, when = "working") {
  const lines = notes.map((n) => `- ${n.file ? `${n.file}: ` : ""}"${n.text.replace(/\s+/g, " ").trim()}"`);
  const head = when === "working" ? [
    "[Cowait] While you were working, the user reviewed your recent changes in a side panel and left these notes.",
    "Take them into account now: fix what they point out, or briefly explain why not."
  ] : [
    "[Cowait] Before sending this message, the user reviewed your recent changes in a side panel and left these notes.",
    "Take them into account along with the message: fix what they point out, or briefly explain why not. Where a note conflicts with the message, follow the message: it is newer."
  ];
  return [...head, ...lines].join("\n");
}

// src/hook.ts
var LOG_CAP = 8 * 1024 * 1024;
function log(ev) {
  try {
    const file = paths.events();
    appendLine(file, JSON.stringify(ev));
    if (fs5.statSync(file).size > LOG_CAP) fs5.renameSync(file, paths.eventsPrev());
  } catch {
  }
}
function tryTo(fn) {
  try {
    fn();
  } catch {
  }
}
var marksDir = () => path8.join(dataDir(), "marks");
var markFile = (sid) => path8.join(marksDir(), sid.replace(/[^\w.-]/g, "_").slice(0, 120));
var MARK_KEEP_MS = 7 * 24 * 60 * 60 * 1e3;
function readMark(sid) {
  try {
    const [phase, at] = fs5.readFileSync(markFile(sid), "utf8").split(" ");
    return { phase: ["idle", "busy", "kept"].find((x) => x === phase), at: Number(at) || void 0 };
  } catch {
    return { phase: void 0 };
  }
}
function writeMark(sid, phase, now) {
  tryTo(() => {
    ensureDir(marksDir());
    fs5.writeFileSync(markFile(sid), `${phase} ${now}`);
  });
}
function forgetMarks(now) {
  tryTo(() => {
    for (const f of fs5.readdirSync(marksDir())) {
      const file = path8.join(marksDir(), f);
      if (now - fs5.statSync(file).mtimeMs > MARK_KEEP_MS) fs5.unlinkSync(file);
    }
  });
}
function hookConfig() {
  const { value: c, broken } = readEdited(paths.config());
  return { relay: c?.feedback !== false, titles: !broken && c?.promptTitles !== false };
}
var nothing = (out = null) => ({ out, delivered: () => void 0, failed: () => void 0 });
function handleHook(raw, now = Date.now(), agent = "claude") {
  const r = hookReply(raw, now, agent);
  r.delivered();
  return r.out;
}
function hookReply(raw, now = Date.now(), agent = "claude") {
  let given;
  try {
    given = JSON.parse(raw);
  } catch {
    return nothing();
  }
  const conversation = agent === "claude" ? "" : conversationOf(given);
  const mark = conversation ? readMark(conversation) : { phase: void 0 };
  const p = readPayload(agent, given, mark.phase);
  if (!p) return nothing(quietReply(agent, given?.hookEventName));
  const name = p?.hook_event_name ?? "";
  const sid = typeof p?.session_id === "string" ? p.session_id : "unknown";
  const cwd = typeof p?.cwd === "string" && p.cwd ? p.cwd : void 0;
  const config = hookConfig();
  const inSubagent = typeof p?.agent_id === "string" && p.agent_id !== "";
  const relay = config.relay && !inSubagent;
  const ev = toEvent(p, now, { titles: config.titles });
  if (ev && agent !== "claude") ev.a = agent;
  const phase = (x) => conversation && !inSubagent && writeMark(conversation, x, now);
  if (ev?.k === "tool" && (name === "PostToolUse" || name === "PostToolUseFailure") && SHELL_TOOLS.has(ev.tool) && cwd) {
    tryTo(() => {
      const took = typeof p.duration_ms === "number" ? p.duration_ms : mark.at !== void 0 ? now - mark.at : void 0;
      const edits = shellEdits(cwd, took, now, typeof p.tool_input?.command === "string" ? p.tool_input.command : "");
      if (edits?.length) ev.edits = edits;
    });
  }
  if (!inSubagent && typeof p?.session_id === "string") {
    if (name === "SessionEnd") tryTo(() => sessionEnded(sid, now));
    else if (name === "UserPromptSubmit") tryTo(() => sessionActive(sid));
  }
  if (name === "UserPromptSubmit" && conversation) forgetMarks(now);
  if (name === "SessionEnd") tryTo(() => conversation && fs5.rmSync(markFile(conversation), { force: true }));
  else if (name !== "Stop" && name !== "StopFailure") phase("busy");
  const carry = (claim, out, onFail) => ({
    out,
    delivered: () => {
      claim.done();
      log({ t: now, k: "delivered", sid, ids: claim.notes.map((n) => n.id), ...agent === "claude" ? {} : { a: agent } });
    },
    failed: () => {
      claim.release();
      onFail?.();
    }
  });
  if (name === "Stop") {
    if (relay && !p.stop_hook_active) {
      const claim = takeNotes(cwd, sid, now);
      if (claim.notes.length) {
        phase("kept");
        return carry(claim, noteReply(agent, name, formatNotes(claim.notes)), () => {
          phase("idle");
          if (ev) log(ev);
        });
      }
      claim.release();
    }
    phase("idle");
    if (ev) log(ev);
    return nothing(quietReply(agent, name));
  }
  if (name === "StopFailure") phase("idle");
  if (ev) log(ev);
  if (relay && takesNotes(agent, name)) {
    const claim = takeNotes(cwd, sid, now);
    if (claim.notes.length) return carry(claim, noteReply(agent, name, formatNotes(claim.notes, name === "UserPromptSubmit" ? "prompt" : "working")));
    claim.release();
  }
  return nothing(quietReply(agent, name === "StopFailure" ? "Stop" : name));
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
  const reply = hookReply(raw, Date.now(), agentFromArgs(process.argv));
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
