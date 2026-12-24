/**
 * Where Cowait finds the programs it starts.
 *
 * Windows looks for a program in the current folder before PATH: libuv (Node's spawn), CreateProcess
 * and cmd.exe all do, unless NoDefaultCurrentDirectoryInExePath is set, and ordinary terminals do not
 * set it. Opened inside a repository someone else made, Cowait would then run that repository's
 * wt.exe, claude.bat or powershell.exe. So: the variable is set for this process (and so for
 * everything it starts) as soon as this module loads, Windows' own tools go by their full path, and
 * other programs are looked up in PATH's absolute folders only.
 *
 * cli.ts and hook.ts import this module first, before anything can start a program.
 */
import fs from 'node:fs';
import path from 'node:path';

/** Windows: never look for a program in the current folder, in this process or the ones it starts. */
export function blockCwdPrograms(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') env.NoDefaultCurrentDirectoryInExePath = '1';
}

blockCwdPrograms();

const SYSTEM = {
  cmd: ['System32', 'cmd.exe'],
  powershell: ['System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'],
  clip: ['System32', 'clip.exe'],
  explorer: ['explorer.exe'],
  taskkill: ['System32', 'taskkill.exe'],
} as const;

/** The full path of one of Windows' own programs. */
export function systemExe(name: keyof typeof SYSTEM, env: NodeJS.ProcessEnv = process.env): string {
  return path.win32.join(env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || 'C:\\Windows', ...SYSTEM[name]);
}

/** spawn's `shell` option: cmd.exe by its full path on Windows, the default /bin/sh elsewhere. */
export function shellExe(platform: NodeJS.Platform = process.platform): string | true {
  return platform === 'win32' ? systemExe('cmd') : true;
}

/**
 * A program's full path from PATH, or undefined. Only absolute folders count: ".", "" or any relative
 * entry would mean the current folder again. Windows tries PATHEXT for a bare name. On Windows use
 * lstat (Windows Terminal's wt.exe is an app alias that stat() cannot open); on POSIX require a
 * regular executable file (stat follows symlinks and rejects directories or non-executable files).
 */
export function onPath(name: string, env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
  const win = platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const exts = win && !p.extname(name) ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  for (const entry of (env.PATH ?? env.Path ?? '').split(p.delimiter)) {
    const dir = entry.replace(/^"(.*)"$/, '$1');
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
        /* not here or not executable */
      }
    }
  }
  return undefined;
}
