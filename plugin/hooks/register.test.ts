import { expect, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type Ran = { argv: readonly string[]; env?: Readonly<Record<string, string>> }
type Answer = { exitCode: number; stdout?: string; stderr?: string } | 'cannot start' | 'times out'

/** /cowait as typed in the terminal's prompt, with the words after it. */
const run = ($: Engine, args = '') =>
  $.command.run({ command: 'cowait', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })

/** The engine beneath the mod: a platform, and the Cowait CLI answering as given. */
function engine(on: On, platform: 'linux' | 'macos' | 'windows', answer: Answer) {
  const ran: Ran[] = []
  const registered: unknown[] = []
  on('command.register', (_, e) => {
    registered.push(e)
    return { value: { command: 'cowait' } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.info', () => ({ value: { platform, transcriptPath: '/t.jsonl' } }))
  on('env.get', (_, e) => ({ value: e.name === 'SystemRoot' ? 'C:\\Windows' : undefined }))
  on('process.run', (_, e) => {
    ran.push({ argv: e.argv, env: e.init?.env })
    if (answer === 'cannot start') throw new Error('ENOENT')
    if (answer === 'times out') throw new Error('process.run: still running after 20000 ms (timed out)')
    return { value: { exitCode: answer.exitCode, stdout: answer.stdout ?? '', stderr: answer.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { ran, registered }
}

test('registers /cowait to run at once, even while Claude works, in a terminal only', async ($, on) => {
  const { registered } = engine(on, 'linux', { exitCode: 0 })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  expect(registered).toHaveLength(1)
  expect(registered[0]).toMatchObject({ name: 'cowait', immediate: true, isTerminalOnly: true })
})

test('runs cowait split and shows what it said, for the person alone', async ($, on) => {
  const { ran } = engine(on, 'linux', { exitCode: 0, stdout: '  ✓ Opened Cowait in a tmux split\n' })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const r = await run($)
  expect(ran[0]?.argv).toEqual(['cowait', 'split'])
  expect(r.text).toBe('✓ Opened Cowait in a tmux split')
  expect(r.isTextDisplayOnly).toBe(true)
})

test('/cowait close runs cowait close', async ($, on) => {
  const { ran } = engine(on, 'macos', { exitCode: 0, stdout: '  ✓ Closed the Cowait panel\n' })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const r = await run($, ' close ')
  expect(ran[0]?.argv).toEqual(['cowait', 'close'])
  expect(r.text).toBe('✓ Closed the Cowait panel')
})

test('anything else shows what /cowait takes, and runs nothing', async ($, on) => {
  const { ran } = engine(on, 'linux', { exitCode: 0 })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const r = await run($, 'rm -rf /')
  expect(ran).toHaveLength(0)
  expect(r.text).toContain('/cowait close')
  // Names every object has are not commands either.
  for (const word of ['constructor', '__proto__', 'toString']) {
    expect((await run($, word)).text).toContain('/cowait close')
  }
  expect(ran).toHaveLength(0)
})

test('on Windows goes through cmd.exe by its full path (the npm shim is cowait.cmd), never finding cowait in the current folder', async ($, on) => {
  const { ran } = engine(on, 'windows', { exitCode: 0, stdout: '  ✓ 已在 Windows Terminal 右侧分屏打开 Cowait\r\n' })
  await $.session.start({ cwd: 'G:\\p', surface: 'terminal', isInteractive: true })
  const r = await run($)
  expect(ran[0]?.argv).toEqual(['C:\\Windows\\System32\\cmd.exe', '/d', '/c', 'cowait', 'split'])
  // A repository's own cowait.bat would otherwise run in its place.
  expect(ran[0]?.env).toMatchObject({ NoDefaultCurrentDirectoryInExePath: '1' })
  expect(r.text).toBe('✓ 已在 Windows Terminal 右侧分屏打开 Cowait')
})

test('shows why it did not open: a panel already running', async ($, on) => {
  engine(on, 'windows', { exitCode: 1, stdout: '  ✗ 另一个 Cowait 面板已经在运行（PID 15548）。\n  • 在那个面板里按 q（或运行 cowait close）关掉它，再运行 cowait split\n' })
  await $.session.start({ cwd: 'G:\\p', surface: 'terminal', isInteractive: true })
  const r = await run($)
  expect(r.text).toContain('另一个 Cowait 面板已经在运行')
  expect(r.text).toContain('/cowait close')
})

test('says how to install Cowait when there is no cowait command', async ($, on) => {
  // cmd.exe: exit 9009, and its own message in the console code page (unreadable here).
  engine(on, 'windows', { exitCode: 9009, stderr: "'cowait' \ufffd\ufffd\ufffd\ufffd" })
  await $.session.start({ cwd: 'G:\\p', surface: 'terminal', isInteractive: true })
  expect((await run($)).text).toContain('npm i -g cowait-cli')
})

test('says how to install Cowait when the command cannot start at all', async ($, on) => {
  engine(on, 'macos', 'cannot start')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  expect((await run($)).text).toContain('npm i -g cowait-cli')
})

test('an older Cowait without close says to update it', async ($, on) => {
  // 1.2.0 and older: an unknown command prints the whole usage, and exits 0.
  engine(on, 'linux', { exitCode: 0, stdout: 'Cowait v1.2.0 — turn time spent waiting on Claude Code into useful time\n\nUsage:\n  cowait                 open the panel\n' })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const text = (await run($, 'close')).text ?? ''
  expect(text).toContain('cowait update')
  expect(text).not.toContain('Usage:')
})

test('when cowait cannot be run at all (missing, or still running at the timeout), says so and how to install', async ($, on) => {
  engine(on, 'linux', 'times out')
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const text = (await run($)).text ?? ''
  expect(text).toContain('Could not run cowait')
  expect(text).toContain('npm i -g cowait-cli')
})
