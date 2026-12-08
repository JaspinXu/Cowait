import type { Register } from 'claude-code'

/** What `/cowait <words>` runs: the words are the Cowait CLI's own subcommand. */
const SUBCOMMANDS: Record<string, 'split' | 'close'> = { '': 'split', open: 'split', split: 'split', close: 'close', quit: 'close' }

const NOT_INSTALLED = [
  'Is Cowait installed and on PATH? If not, install it, connect it to Claude Code, then run /cowait again:',
  '  npm i -g cowait-cli && cowait install',
  '没找到 cowait 命令：先 npm i -g cowait-cli，再 cowait install，然后重新输入 /cowait',
].join('\n')

const OLD_CLI = [
  'This Cowait has no close command yet: press q in the panel, or update Cowait (cowait update).',
  '这个版本的 Cowait 还没有 close：在面板里按 q 关掉，或者更新 Cowait（cowait update）',
].join('\n')

const USAGE = '/cowait opens the Cowait panel in a split, /cowait close quits it · /cowait 打开面板，/cowait close 关掉它'

/** The CLI's lines, without the indent it prints them with in a shell. */
const tidy = (out: string) =>
  out
    .split(/\r?\n/)
    .map((l) => l.replace(/^ {2}/, '').trimEnd())
    .filter((l) => l !== '')
    .join('\n')

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'cowait',
      description: 'Open the Cowait panel in a split beside Claude Code (/cowait close quits it)',
      argumentHint: '[close]',
      // It only opens or closes a pane: fine while Claude is working, and no turn of the model.
      immediate: true,
      // It splits the terminal this session runs in.
      isTerminalOnly: true,
    })
    return next(e)
  })

  on('command.run', { command: 'cowait' }, async ($, e) => {
    // Its text is for the person alone: opening a pane is no business of the model's.
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const })
    const word = (e.args ?? '').trim().toLowerCase()
    // Own keys only: `constructor` or `__proto__` would otherwise find something on every object.
    const sub = Object.hasOwn(SUBCOMMANDS, word) ? SUBCOMMANDS[word] : undefined
    if (!sub) return say(USAGE)
    const { platform } = await $.session.info()
    let argv: string[]
    let env: Record<string, string> | undefined
    if (platform === 'windows') {
      // npm installs cowait as cowait.cmd, which only cmd.exe runs. cmd.exe by its full path, and told
      // not to look in the current folder first: a repository's own cowait.bat must never run instead.
      const root = (await $.env.get('SystemRoot')) ?? 'C:\\Windows'
      argv = [`${root}\\System32\\cmd.exe`, '/d', '/c', 'cowait', sub]
      env = { NoDefaultCurrentDirectoryInExePath: '1' }
    } else argv = ['cowait', sub]
    let ran: { exitCode: number; stdout: string; stderr: string }
    try {
      // close waits up to 5 s for the panel to save and quit; split up to 15 s for the terminal.
      ran = await $.process.run(argv, { env, timeoutMs: 20_000 })
    } catch (err) {
      // It rejects when cowait cannot start, and when it is still running at the timeout: say which.
      return say(`Could not run cowait ${sub}: ${String((err as Error)?.message ?? err).slice(0, 200)}\n${NOT_INSTALLED}`)
    }
    // cmd.exe: 9009 is "not recognized as a command".
    if (ran.exitCode === 9009 || ran.exitCode === 127) return say(NOT_INSTALLED)
    const out = tidy(`${ran.stdout}\n${ran.stderr}`)
    // Cowait 1.2.0 and older know no close: an unknown command prints the whole usage.
    if (/^Cowait v\d/m.test(out)) return say(OLD_CLI)
    // Its hints name the shell commands; here the same thing is a slash command.
    return say(out.replace(/(?<![\w/-])cowait close\b/g, '/cowait close').replace(/(?<![\w/-])cowait split\b/g, '/cowait') || `cowait ${sub}: exit ${ran.exitCode}`)
  })
}
