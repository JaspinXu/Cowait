/**
 * The coding agents Cowait sits next to. Claude Code came first, so its hook payload is the shape
 * everything else in Cowait reads; this file turns every other tool's payload into that shape, and
 * Cowait's answer back into the words that tool understands. Nothing outside this file (and the
 * settings side, install.ts) knows how the tools differ.
 *
 * The hook bundle imports it: no dependencies, and nothing that starts slowly.
 */
import path from 'node:path';

export type AgentId = 'claude' | 'codex' | 'antigravity' | 'gemini' | 'qwen';

/** In the order they are offered. */
export const AGENT_IDS: AgentId[] = ['claude', 'codex', 'antigravity', 'gemini', 'qwen'];

/** `name`: the assistant ("Claude finished"). `product`: the program ("open a new Claude Code session"). */
export const AGENTS: Record<AgentId, { name: string; product: string }> = {
  claude: { name: 'Claude', product: 'Claude Code' },
  codex: { name: 'Codex', product: 'Codex' },
  antigravity: { name: 'Antigravity', product: 'Antigravity' },
  gemini: { name: 'Gemini', product: 'Gemini CLI' },
  qwen: { name: 'Qwen', product: 'Qwen Code' },
};

/** The hook's argument that says whose payload is on stdin (none: Claude Code). */
export const AGENT_FLAG = '--agent=';

export function agentFromArgs(args: string[]): AgentId {
  const id = args.find((a) => a.startsWith(AGENT_FLAG))?.slice(AGENT_FLAG.length);
  return AGENT_IDS.find((a) => a === id) ?? 'claude';
}

/** One file one tool call changed, as Claude Code's Edit or Write would report it. */
export interface FileEdit {
  tool_name: 'Edit' | 'Write' | 'MultiEdit';
  tool_input: Record<string, unknown>;
  tool_response?: unknown;
}

/** A payload in Claude Code's shape. `edits`: the files one call changed, when it can be several. */
export interface Payload {
  hook_event_name: string;
  session_id?: string;
  cwd?: string;
  agent_id?: string;
  edits?: FileEdit[];
  [k: string]: unknown;
}

/**
 * What the hook remembers between two calls of one conversation (tools that do not say themselves):
 * `idle` after a turn ended, `kept` after a note kept the agent going past its stop.
 */
export type Phase = 'idle' | 'busy' | 'kept' | undefined;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});

/** A tool's file path, absolute: patches may name files relative to the session's folder. */
function absolute(file: string, cwd: string): string {
  if (!file || path.isAbsolute(file) || /^[a-z]:[\\/]/i.test(file) || !cwd) return file;
  return path.join(cwd, file);
}

// ------------------------------------------------------------------ Codex's patches

/** Files shown of one patch (the same cap as for a shell command's changes). */
const MAX_PATCH_FILES = 40;

/**
 * Codex edits files with one tool, `apply_patch`, whose input is a patch in its own format:
 *
 *   *** Begin Patch
 *   *** Update File: src/a.ts        (then optionally *** Move to: src/b.ts)
 *   @@ function main()
 *    context
 *   -old
 *   +new
 *   *** Add File: src/c.ts
 *   +every line
 *   *** Delete File: src/d.ts
 *   *** End Patch
 *
 * There are no line numbers, so each @@ section becomes a before/after pair; one with a heading is `under`
 * it, since its own lines come more than once in the file. "Add File" also writes over a file that is
 * there, without a word (`unsure`). A deleted file has nothing left to show, the same as one a shell
 * command removed.
 */
export function parsePatch(patch: string, cwd = ''): FileEdit[] {
  const out: FileEdit[] = [];
  let file = '';
  let added: string[] | null = null;
  let edits: { old: string[]; new: string[]; under: boolean }[] | null = null;
  const flush = () => {
    if (file && added) out.push({ tool_name: 'Write', tool_input: { file_path: file, content: added.map((l) => `${l}\n`).join('') }, tool_response: { type: 'create', unsure: true } });
    else if (file && edits) {
      const changed = edits.map((e) => ({ old_string: e.old.join('\n'), new_string: e.new.join('\n'), ...(e.under ? { under: true } : {}) })).filter((e) => e.old_string !== e.new_string);
      if (changed.length === 1) out.push({ tool_name: 'Edit', tool_input: { file_path: file, ...changed[0], whole_lines: true } });
      else if (changed.length) out.push({ tool_name: 'MultiEdit', tool_input: { file_path: file, edits: changed, whole_lines: true } });
    }
    file = '';
    added = null;
    edits = null;
  };
  for (const raw of patch.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const head = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(line);
    if (head) {
      const name = absolute(head[2].trim(), cwd);
      if (head[1] === 'Move to') {
        if (file) file = name;
        continue;
      }
      flush();
      if (head[1] === 'Add File') [file, added] = [name, []];
      else if (head[1] === 'Update File') [file, edits] = [name, []];
      continue;
    }
    if (/^\*\*\* (Begin|End) Patch/.test(line)) {
      flush();
      continue;
    }
    if (added) {
      if (line.startsWith('+')) (added as string[]).push(line.slice(1));
      continue;
    }
    if (!edits) continue;
    const list = edits as { old: string[]; new: string[]; under: boolean }[];
    if (line.startsWith('@@')) {
      // Several headings lead to one section: a class, then its method.
      const last = list[list.length - 1];
      const under = !!line.slice(2).trim() || (!!last?.under && !last.old.length && !last.new.length);
      list.push({ old: [], new: [], under });
      continue;
    }
    if (line.startsWith('*** End of File')) continue;
    // The first section may come without its @@ line.
    if (!list.length) list.push({ old: [], new: [], under: false });
    const cur = list[list.length - 1];
    if (line.startsWith('-')) cur.old.push(line.slice(1));
    else if (line.startsWith('+')) cur.new.push(line.slice(1));
    else if (line.startsWith(' ') || line === '') {
      cur.old.push(line.slice(1));
      cur.new.push(line.slice(1));
    }
  }
  flush();
  return out.slice(0, MAX_PATCH_FILES);
}

/** The tool answered that it did not work: nothing was changed. */
const failedText = (r: unknown) => typeof r === 'string' && /^\s*(?:Exit code: (?!0\b)-?\d+|apply_patch verification failed|error[:\s])/i.test(r);

function fromCodex(p: any): Payload | null {
  if (p.hook_event_name === 'PermissionRequest') return asksPermission(p, 'codex', str(p.tool_name));
  if (p.hook_event_name === 'PostToolUse' && p.tool_name === 'apply_patch')
    return { ...p, tool_response: undefined, edits: failedText(p.tool_response) ? [] : parsePatch(str(p.tool_input?.command), str(p.cwd)) };
  return p;
}

/** Only the tool's name: a command line can hold a token. */
function asksPermission(p: any, agent: AgentId, tool: string): Payload {
  return { ...p, hook_event_name: 'Notification', notification_type: 'permission_prompt', message: `${AGENTS[agent].name} needs your permission to use ${tool || 'a tool'}` };
}

// ------------------------------------------------------------------ Gemini CLI and Qwen Code (one family)

/** The unified diff these tools show the user, as Claude Code's structuredPatch. */
export function readUnified(diff: string): { oldStart: number; newStart: number; lines: string[] }[] {
  const out: { oldStart: number; newStart: number; lines: string[] }[] = [];
  for (const line of diff.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) out.push({ oldStart: Number(h[1]), newStart: Number(h[2]), lines: [] });
    else if (out.length && /^[ +\-\\]/.test(line)) out[out.length - 1].lines.push(line.endsWith('\r') ? line.slice(0, -1) : line);
  }
  return out.filter((h) => h.lines.length);
}

/** `llmContent`: a string, or a list of strings and {text} parts. */
function contentText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((x) => (typeof x === 'string' ? x : str(x?.text))).join('\n');
  return str(obj(c).text);
}

function fromGeminiTool(p: any): Payload {
  const input = obj(p.tool_input);
  const resp = obj(p.tool_response);
  const base = { ...p, hook_event_name: 'PostToolUse', edits: undefined };
  switch (p.tool_name) {
    case 'run_shell_command':
      return { ...base, tool_name: 'Bash', tool_response: { output: contentText(resp.llmContent) } };
    case 'write_file':
    case 'replace':
    case 'edit': {
      if (resp.error) return { ...base, tool_response: undefined, edits: [] };
      const shown = obj(resp.returnDisplay);
      const file = absolute(str(input.file_path) || str(shown.filePath), str(p.cwd));
      const created = shown.isNewFile === true || (p.tool_name !== 'write_file' && !str(input.old_string) && !!str(input.new_string) && !str(shown.originalContent));
      const patch = typeof shown.fileDiff === 'string' ? readUnified(shown.fileDiff) : [];
      const tool_response = { type: created ? 'create' : 'update', structuredPatch: patch, asIs: true, originalFile: shown.originalContent, newFile: shown.newContent };
      if (p.tool_name === 'write_file' || created)
        return { ...base, tool_response: undefined, edits: [{ tool_name: 'Write', tool_input: { file_path: file, content: str(input.content) || str(input.new_string) }, tool_response }] };
      return { ...base, tool_response: undefined, edits: [{ tool_name: 'Edit', tool_input: { file_path: file, old_string: str(input.old_string), new_string: str(input.new_string) }, tool_response }] };
    }
    default:
      return base;
  }
}

function fromGemini(p: any): Payload | null {
  switch (p.hook_event_name) {
    case 'BeforeAgent':
      // A note that kept it going past its stop comes back as a message of its own (0.74): Cowait's
      // words (formatNotes), not yours, and still the same turn.
      return { ...p, hook_event_name: str(p.prompt).startsWith('[Cowait] ') ? 'BetweenSteps' : 'UserPromptSubmit' };
    case 'AfterTool':
      return fromGeminiTool(p);
    case 'AfterAgent':
      return { ...p, hook_event_name: 'Stop' };
    case 'Notification':
      return p.notification_type === 'ToolPermission' ? asksPermission(p, 'gemini', str(obj(p.details).tool_name) || str(obj(p.details).title)) : null;
    default:
      return p;
  }
}

/** Qwen Code uses Claude Code's event names with Gemini CLI's tools. */
function fromQwen(p: any): Payload | null {
  if (p.hook_event_name === 'PostToolUse') return fromGeminiTool(p);
  return p.hook_event_name === 'PostToolUseFailure' && p.tool_name === 'run_shell_command' ? { ...p, tool_name: 'Bash' } : p;
}

// ------------------------------------------------------------------ Antigravity

function fromAntigravity(p: any, phase: Phase): Payload | null {
  const id = str(p.conversationId);
  const root = str(p.rootConversationId) || id;
  const cwd = str(p.cwd) || (Array.isArray(p.workspacePaths) ? str(p.workspacePaths[0]) : '');
  const inSubagent = root !== id;
  const base: Payload = { hook_event_name: '', session_id: root || undefined, cwd, ...(inSubagent ? { agent_id: id } : {}) };
  switch (p.hookEventName) {
    case 'PreInvocation': {
      // Before every call to the model. A subagent's calls are part of the turn it belongs to.
      if (inSubagent) return null;
      // A new turn: the last one ended, or (it was cut short, no Stop came) counting starts again.
      const fresh = phase === undefined || phase === 'idle' || (phase === 'busy' && p.invocationNum === 0);
      return fresh ? { ...base, hook_event_name: 'UserPromptSubmit', prompt: str(p.lastUserInput) } : { ...base, hook_event_name: 'BetweenSteps' };
    }
    case 'PostToolUse': {
      const args = obj(obj(p.toolCall).args);
      const name = str(obj(p.toolCall).name);
      const done = { ...base, hook_event_name: 'PostToolUse', tool_name: name };
      const file = absolute(str(args.Path), cwd);
      if (name === 'run_command') return { ...done, tool_name: 'Bash', tool_input: { command: str(args.CommandLine) }, tool_response: { output: str(p.result) || str(p.error) } };
      if (name !== 'write_file' && name !== 'edit_file') return done;
      if (str(p.error)) return { ...done, edits: [] };
      if (name === 'edit_file') return { ...done, edits: [{ tool_name: 'Edit', tool_input: { file_path: file, old_string: str(args.Target), new_string: str(args.Replacement) } }] };
      if (args.Append === true) return { ...done, edits: [{ tool_name: 'Edit', tool_input: { file_path: file, old_string: '', new_string: str(args.Content) } }] };
      return { ...done, edits: [{ tool_name: 'Write', tool_input: { file_path: file, content: str(args.Content) } }] };
    }
    case 'Stop':
      if (inSubagent) return null;
      if (p.terminationReason === 'ERROR') return { ...base, hook_event_name: 'StopFailure', error: 'unknown', last_assistant_message: str(p.error) };
      return { ...base, hook_event_name: 'Stop', stop_hook_active: p.continuationActive === true };
    default:
      return null;
  }
}

// ------------------------------------------------------------------ in and out

/** Any tool's payload in Claude Code's shape, or null when there is nothing in it for Cowait. */
export function readPayload(agent: AgentId, p: any, phase?: Phase): Payload | null {
  if (!p || typeof p !== 'object') return null;
  if (agent === 'codex') return fromCodex(p);
  if (agent === 'gemini') return fromGemini(p);
  if (agent === 'qwen') return fromQwen(p);
  if (agent === 'antigravity') return fromAntigravity(p, phase);
  return p;
}

/** The conversation a payload belongs to, before it is translated (the key of its remembered phase). */
export const conversationOf = (p: any): string => str(p?.session_id) || str(p?.rootConversationId) || str(p?.conversationId);

/**
 * Can a note go out as the answer to this event? `Stop` always can (it keeps the agent going).
 * Antigravity's PostToolUse takes no text, so its notes go with the next call to the model instead.
 */
export function takesNotes(agent: AgentId, event: string): boolean {
  if (event === 'UserPromptSubmit') return true;
  return agent === 'antigravity' ? event === 'BetweenSteps' : event === 'PostToolUse' || event === 'PostToolUseFailure';
}

/** The answer that hands `text` to the agent, in its own words. `event` is Claude Code's name for it. */
export function noteReply(agent: AgentId, event: string, text: string): string {
  if (event === 'Stop') {
    if (agent === 'antigravity') return JSON.stringify({ decision: 'continue', reason: text });
    return JSON.stringify({ decision: agent === 'gemini' ? 'deny' : 'block', reason: text });
  }
  if (agent === 'antigravity') return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
  const own = agent === 'gemini' ? (event === 'UserPromptSubmit' ? 'BeforeAgent' : 'AfterTool') : event;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: own, additionalContext: text } });
}

/** What to print when there is nothing to say: Antigravity wants an answer to every hook. */
export function quietReply(agent: AgentId, event: unknown): string | null {
  if (agent !== 'antigravity') return null;
  return event === 'Stop' ? '{"decision":"stop"}' : '{}';
}
