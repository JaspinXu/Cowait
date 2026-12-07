import { describe, it, expect } from 'vitest';
import { installKind, isNewer, latestVersion, replacesInPlace, updateCommand, REGISTRY_LATEST, RELEASES } from '../src/update.js';

const reply = (body: unknown, ok = true) => async () => ({ ok, json: async () => body });

describe('installKind', () => {
  it('tells binary, npm and clone installs apart', () => {
    expect(installKind('/any/where', true)).toBe('binary');
    expect(installKind('/usr/local/lib/node_modules/cowait', false)).toBe('npm');
    expect(installKind('C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\cowait', false)).toBe('npm');
    expect(installKind('G:\\Cowait', false)).toBe('clone');
    expect(installKind('/home/me/src/cowait', false)).toBe('clone');
    expect(installKind('/home/me/node_modules_backup/cowait', false)).toBe('clone');
  });

  it('is a clone when running these tests from a checkout', () => {
    expect(installKind()).toBe('clone');
  });
});

describe('isNewer', () => {
  it('compares versions the semver way', () => {
    expect(isNewer('0.3.0', '0.2.0')).toBe(true);
    expect(isNewer('0.2.10', '0.2.9')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.2.0', '0.2.0')).toBe(false);
    expect(isNewer('0.2.0', '0.3.0')).toBe(false);
    expect(isNewer('v0.3.0', '0.2.0')).toBe(true);
  });

  it('orders pre-releases before their release', () => {
    expect(isNewer('1.0.0', '1.0.0-beta.2')).toBe(true);
    expect(isNewer('1.0.0-beta.2', '1.0.0')).toBe(false);
    expect(isNewer('1.0.0-beta.10', '1.0.0-beta.2')).toBe(true);
    expect(isNewer('1.0.0-beta', '1.0.0-alpha.5')).toBe(true);
    expect(isNewer('1.0.0-alpha.1', '1.0.0-alpha')).toBe(true);
    expect(isNewer('1.0.0-alpha', '1.0.0-1')).toBe(true); // alphanumeric ids sort after numeric ones
    expect(isNewer('1.0.0+build.5', '1.0.0')).toBe(false); // build metadata does not count
  });

  it('says no to anything that is not a version', () => {
    expect(isNewer('latest', '0.2.0')).toBe(false);
    expect(isNewer('0.3', '0.2.0')).toBe(false);
    expect(isNewer('0.3.0', '')).toBe(false);
  });
});

describe('latestVersion', () => {
  it('asks the npm registry and returns the version', async () => {
    let asked = '';
    let signal: AbortSignal | undefined;
    const v = await latestVersion({
      fetch: async (url, init) => {
        asked = url;
        signal = init?.signal;
        return { ok: true, json: async () => ({ name: 'cowait', version: '0.3.1' }) };
      },
    });
    expect(v).toBe('0.3.1');
    expect(asked).toBe(REGISTRY_LATEST);
    expect(asked).toBe('https://registry.npmjs.org/cowait-cli/latest');
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('returns null instead of throwing', async () => {
    expect(await latestVersion({ fetch: reply({ error: 'Not found' }, false) })).toBeNull();
    expect(await latestVersion({ fetch: reply({ version: 'not-a-version' }) })).toBeNull();
    expect(await latestVersion({ fetch: reply(null) })).toBeNull();
    expect(
      await latestVersion({
        fetch: async () => {
          throw new Error('ENOTFOUND');
        },
      }),
    ).toBeNull();
    expect(await latestVersion({ fetch: async () => ({ ok: true, json: async () => JSON.parse('{oops') }) })).toBeNull();
  });

  it('gives up after the timeout, even if fetch ignores the abort signal', async () => {
    const t0 = Date.now();
    const v = await latestVersion({ fetch: () => new Promise(() => undefined), timeoutMs: 50 });
    expect(v).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('aborts a real request on timeout', async () => {
    let aborted = false;
    const v = await latestVersion({
      timeoutMs: 30,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(new Error('aborted'));
          });
        }),
    });
    expect(v).toBeNull();
    expect(aborted).toBe(true);
  });
});

describe('updateCommand: a binary is updated where it is', () => {
  const win = { platform: 'win32' as const, env: { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, home: 'C:\\Users\\me' };
  const nix = { platform: 'linux' as const, env: {}, home: '/home/me' };

  it('passes a custom install folder to the installer, so it replaces this copy and the hooks keep pointing at it', () => {
    expect(updateCommand('binary', 'en', { ...win, execPath: 'D:\\tools\\cowait\\cowait.exe' })).toBe(`$env:COWAIT_INSTALL_DIR='D:\\tools\\cowait'; irm ${RELEASES}/install.ps1 | iex`);
    expect(updateCommand('binary', 'en', { ...win, execPath: "D:\\O'Neil tools\\COWAIT.EXE" })).toBe(`$env:COWAIT_INSTALL_DIR='D:\\O''Neil tools'; irm ${RELEASES}/install.ps1 | iex`);
    expect(updateCommand('binary', 'en', { ...nix, execPath: '/opt/my tools/cowait' })).toBe(`curl -fsSL ${RELEASES}/install.sh | COWAIT_INSTALL_DIR='/opt/my tools' sh`);
  });

  it('keeps the plain command for the default folder and for a file downloaded by hand', () => {
    expect(updateCommand('binary', 'en', { ...win, execPath: 'C:\\Users\\me\\AppData\\Local\\Programs\\cowait\\cowait.exe' })).toBe(`irm ${RELEASES}/install.ps1 | iex`);
    expect(updateCommand('binary', 'en', { ...nix, execPath: '/home/me/.cowait/bin/cowait' })).toBe(`curl -fsSL ${RELEASES}/install.sh | sh`);
    // The installer writes cowait.exe, never cowait-windows-x64.exe: pointing it at Downloads would only add a second copy there.
    expect(updateCommand('binary', 'en', { ...win, execPath: 'C:\\Users\\me\\Downloads\\cowait-windows-x64.exe' })).toBe(`irm ${RELEASES}/install.ps1 | iex`);
    expect(replacesInPlace({ ...win, execPath: 'C:\\Users\\me\\Downloads\\cowait-windows-x64.exe' })).toBe(false);
    expect(replacesInPlace({ ...nix, execPath: '/home/me/Downloads/cowait-linux-x64' })).toBe(false);
    expect(replacesInPlace({ ...win, execPath: 'D:\\tools\\cowait\\cowait.exe' })).toBe(true);
  });
});

describe('updateCommand: global installs by other package managers', () => {
  it('uses the package manager the package lives under', () => {
    for (const [root, cmd] of [
      ['/home/u/.local/share/pnpm/global/5/.pnpm/cowait-cli@1.1.0/node_modules/cowait-cli', 'pnpm add -g cowait-cli@latest'],
      ['C:\\Users\\u\\AppData\\Local\\pnpm\\global\\5\\.pnpm\\cowait-cli@1.1.0\\node_modules\\cowait-cli', 'pnpm add -g cowait-cli@latest'],
      ['/home/u/.bun/install/global/node_modules/cowait-cli', 'bun add -g cowait-cli@latest'],
      ['/home/u/.config/yarn/global/node_modules/cowait-cli', 'yarn global add cowait-cli@latest'],
      ['C:\\Users\\u\\AppData\\Local\\Yarn\\Data\\global\\node_modules\\cowait-cli', 'yarn global add cowait-cli@latest'],
      ['/usr/local/lib/node_modules/cowait-cli', 'npm i -g cowait-cli@latest'],
    ]) {
      expect(installKind(root, false), root).toBe('npm');
      expect(updateCommand('npm', 'en', { root }), root).toBe(cmd);
    }
  });
});

describe('updateCommand', () => {
  it('gives the exact command for each kind of install', () => {
    expect(updateCommand('npm', 'en')).toBe('npm i -g cowait-cli@latest');
    expect(updateCommand('clone', 'zh', { root: 'G:\\Cowait' })).toBe('git -C "G:\\Cowait" pull --ff-only');
    expect(updateCommand('binary', 'en', { platform: 'win32' })).toBe('irm https://github.com/JaspinXu/Cowait/releases/latest/download/install.ps1 | iex');
    expect(updateCommand('binary', 'en', { platform: 'linux' })).toBe('curl -fsSL https://github.com/JaspinXu/Cowait/releases/latest/download/install.sh | sh');
    expect(updateCommand('binary', 'zh', { platform: 'darwin' })).toBe(updateCommand('binary', 'en', { platform: 'linux' }));
  });
});
