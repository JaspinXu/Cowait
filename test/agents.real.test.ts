import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyEvents } from '../src/engine/reducer.js';
import { newState } from '../src/engine/state.js';
import { readEvents, tempDir } from './helpers.js';

/**
 * The real Gemini CLI and Qwen Code with Cowait's hooks, installed by `cowait install`. Only the model
 * is made up: a small server on this machine that asks for the same five steps every time, so no
 * account is needed. Only where asked: COWAIT_AGENTS names them, as .github/workflows/agents.yml does.
 */
const agents = (process.env.COWAIT_AGENTS ?? '').split(',').filter(Boolean);
const cli = path.resolve(__dirname, '..', 'dist', 'cli.js');

type Step = { tool: string; args: Record<string, unknown> } | { say: string };

/** Everything the agent sent to the model, and a model that takes the steps one by one. */
function model(steps: Step[], onStep: (n: number) => void) {
  const asked: string[] = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const url = req.url ?? '';
      const gemini = url.includes('/models/') && url.includes(':');
      const stream = url.includes('stream') || /"stream":\s*true/.test(body);
      // Side questions (a title, which model to use, counting) carry no tools: any short answer will do.
      const main = gemini ? /"functionDeclarations"/.test(body) : /"tools":\s*\[\s*\{/.test(body);
      if (main) asked.push(body);
      const step: Step = main ? (steps[n] ?? { say: 'done' }) : { say: '{}' };
      if (main) onStep(n++);
      if (gemini && url.includes(':countTokens')) return res.setHeader('content-type', 'application/json').end('{"totalTokens":10}');
      const usage = { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 };
      const parts = 'say' in step ? [{ text: step.say }] : [{ functionCall: { name: step.tool, args: step.args } }];
      const answer = { candidates: [{ index: 0, content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: usage };
      const call = 'say' in step ? {} : { tool_calls: [{ index: 0, id: `call_${n}`, type: 'function', function: { name: step.tool, arguments: JSON.stringify(step.args) } }] };
      const words = 'say' in step ? { content: step.say } : { content: null };
      const finish_reason = 'say' in step ? 'stop' : 'tool_calls';
      const head = { id: `chat_${n}`, created: 1, model: 'pretend' };
      const tokens = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
      if (stream) {
        res.setHeader('content-type', 'text/event-stream');
        if (gemini) return res.end(`data: ${JSON.stringify(answer)}\r\n\r\n`);
        const chunk = { ...head, object: 'chat.completion.chunk' };
        res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: { role: 'assistant', ...words, ...call }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason }], usage: tokens })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.setHeader('content-type', 'application/json');
      if (gemini) return res.end(JSON.stringify(answer));
      res.end(JSON.stringify({ ...head, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', ...words, ...call }, finish_reason }], usage: tokens }));
    });
  });
  return { server, asked };
}

/** How each one runs unattended with that model. `home` files are its own settings: this folder is trusted. */
const AGENTS: Record<string, { args: string[]; env: (url: string) => NodeJS.ProcessEnv; home: (project: string) => Record<string, unknown> }> = {
  gemini: {
    args: ['--yolo', '--skip-trust', '-m', 'gemini-2.5-flash', '-p'],
    env: (url) => ({ GEMINI_API_KEY: 'pretend', GOOGLE_GEMINI_BASE_URL: url, GEMINI_CLI_TRUST_WORKSPACE: 'true' }),
    home: () => ({ '.gemini/settings.json': { security: { auth: { selectedType: 'gemini-api-key' } } } }),
  },
  qwen: {
    args: ['--yolo', '--auth-type', 'openai', '-m', 'pretend', '-p'],
    env: (url) => ({ OPENAI_API_KEY: 'pretend', OPENAI_BASE_URL: `${url}/v1`, OPENAI_MODEL: 'pretend' }),
    home: (project) => ({ '.qwen/settings.json': { security: { folderTrust: { enabled: true } } }, '.qwen/trustedFolders.json': { [project]: 'TRUST_FOLDER' } }),
  },
};

/** What is heard besides the tools. Qwen Code says it signed in, and run like this never says the session ended. */
const ENDS: Record<string, string[]> = {
  gemini: ['prompt', 'delivered', 'delivered', 'stop', 'end'],
  qwen: ['notify', 'prompt', 'delivered', 'delivered', 'stop'],
};

let stop: (() => void) | undefined;
afterEach(() => stop?.());

describe.runIf(agents.length)('real agents with a made-up model', () => {
  it.each(agents)('%s: a turn with edits, a command and two notes', async (id) => {
    const home = tempDir(`real-${id}-`);
    const project = path.join(home, 'project');
    const data = path.join(home, 'cowait');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, 'a.ts'), 'const keep = 1;\nconst word = "old";\n');
    const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: project });
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'start');

    const { args, env, home: own } = AGENTS[id];
    for (const [name, content] of Object.entries(own(project))) {
      fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
      fs.writeFileSync(path.join(home, name), JSON.stringify(content));
    }

    // Nothing of yours: its settings, sign-ins and sessions all live in the test's own home folder.
    // On GitHub's machines Gemini CLI hides most variables from hooks (COWAIT_HOME too): they are not a user's.
    const mine = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GITHUB_')));
    const base = { ...mine, HOME: home, USERPROFILE: home, COWAIT_HOME: data, COWAIT_TOOLS: id, NO_COLOR: '1' };
    const installed = spawnSync(process.execPath, [cli, 'install', id, '--project', '--yes'], { cwd: project, env: base, encoding: 'utf8' });
    expect(installed.status, installed.stdout + installed.stderr).toBe(0);

    const write = `node -e "require('fs').writeFileSync('c.txt','by a command')"`;
    // Exits with 3 after writing: Qwen Code reports that as another event than a command that worked.
    const fails = `node -e "require('fs').writeFileSync('d.txt','before it failed');process.exit(3)"`;
    const steps: Step[] = [
      { tool: 'replace', args: { file_path: path.join(project, 'a.ts'), old_string: '"old"', new_string: '"new"', instruction: 'change the word' } },
      { tool: 'write_file', args: { file_path: path.join(project, 'b.ts'), content: 'export const b = 2;\n' } },
      { tool: 'run_shell_command', args: { command: write, description: 'write c.txt', is_background: false } },
      { tool: 'run_shell_command', args: { command: fails, description: 'write d.txt, then fail', is_background: false } },
      { say: 'All done.' },
    ];
    if (id === 'qwen') {
      steps[0] = { tool: 'edit', args: { file_path: path.join(project, 'a.ts'), old_string: '"old"', new_string: '"new"' } };
      steps.unshift({ tool: 'read_file', args: { file_path: path.join(project, 'a.ts') } });
    }
    // You write one note while it is busy with its second answer, another while it says it is done.
    const note = (nid: string, text: string) => {
      const dir = path.join(data, 'feedback');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${nid}.json`), JSON.stringify({ id: nid, t: Date.now(), file: 'a.ts', text, cwd: project }));
    };
    const { server, asked } = model(steps, (n) => {
      if (n === 1) note('n1', 'NOTE-ON-THE-WAY');
      if (n === steps.length - 1) note('n2', 'NOTE-AT-THE-END');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    let said = '';
    const child = spawn(`${id} ${[...args, '"please change the word"'].join(' ')}`, { cwd: project, shell: true, env: { ...base, ...env(url) }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => (said += d));
    child.stderr.on('data', (d) => (said += d));
    stop = () => {
      server.closeAllConnections();
      server.close();
      child.kill();
    };
    const code = await new Promise((r) => child.on('close', r));

    const events = readEvents(data);
    const story = `${said.slice(-1500)}\n${events.map((e) => JSON.stringify(e).slice(0, 300)).join('\n')}`;
    expect(code, story).toBe(0);
    expect(events.every((e) => e.a === id), story).toBe(true);
    expect(events.filter((e) => e.k !== 'tool').map((e) => e.k), story).toEqual(ENDS[id]);

    // The panel's side of it: one turn with your words as its title, and a card for each file.
    const state = newState();
    applyEvents(state, events);
    const cards = state.review.map((c) => path.basename(c.file)).sort();
    expect(cards, story).toEqual(['a.ts', 'b.ts', 'c.txt', 'd.txt']);
    expect(state.turns.map((x) => x.title), story).toEqual(['please change the word']);
    // And both notes reached the model: the first before it was done, the second instead of stopping.
    expect(asked.findIndex((b) => b.includes('NOTE-ON-THE-WAY')), story).toBeLessThan(steps.length);
    expect(asked.findIndex((b) => b.includes('NOTE-ON-THE-WAY')), story).toBeGreaterThan(0);
    expect(asked.findIndex((b) => b.includes('NOTE-AT-THE-END')), story).toBe(steps.length);
  }, 110_000);
});
