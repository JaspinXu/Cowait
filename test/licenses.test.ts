import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs build script, no type declarations
import { licenseAllowed, thirdPartyNotices } from '../scripts/notices.mjs';

const root = path.resolve(__dirname, '..');

describe('third-party licenses', () => {
  it('dist/ carries the license of every bundled library', () => {
    const text = fs.readFileSync(path.join(root, 'dist/THIRD_PARTY_LICENSES.txt'), 'utf8');
    for (const name of ['ink', 'react', 'react-reconciler', 'yoga-layout', 'diff', 'signal-exit']) {
      expect(text).toMatch(new RegExp(`^${name} \\d[^\\n]*\\((MIT|ISC|BSD-3-Clause)\\)$`, 'm'));
    }
    // yoga-layout ships no license file: its copyright line from the sources, under the MIT text.
    expect(text).toContain('Copyright (c) Meta Platforms, Inc. and affiliates.');
    // es-toolkit's NOTICE (Lodash's copyright) goes along with its license.
    expect(text).toContain('Lodash copyright notice');
  });

  it('allows permissive licenses only', () => {
    for (const ok of ['MIT', 'ISC', 'BSD-3-Clause', 'Apache-2.0', '(MIT OR CC0-1.0)', 'MIT AND ISC']) expect(licenseAllowed(ok), ok).toBe(true);
    for (const no of ['GPL-3.0', 'AGPL-3.0-only', 'LGPL-2.1', 'MIT AND GPL-2.0', 'UNLICENSED', '', undefined]) expect(licenseAllowed(no), String(no)).toBe(false);
  });

  it('stops the build for a copyleft library or one with no license text', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cowait-lic-'));
    try {
      fs.copyFileSync(path.join(root, 'LICENSE'), path.join(dir, 'LICENSE'));
      const pkg = (name: string, license: string, file?: string) => {
        const d = path.join(dir, 'node_modules', name);
        fs.mkdirSync(d, { recursive: true });
        fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name, version: '1.0.0', license }));
        if (file) fs.writeFileSync(path.join(d, 'LICENSE'), file);
      };
      const meta = (...names: string[]) => ({
        outputs: { 'dist/cli.js': { inputs: Object.fromEntries(names.map((n) => [`node_modules/${n}/index.js`, { bytesInOutput: 10 }])) } },
      });
      pkg('fine', 'MIT', 'MIT License\n\nCopyright (c) Someone');
      pkg('copyleft', 'GPL-3.0', 'GNU GENERAL PUBLIC LICENSE');
      pkg('bare', 'MIT');
      expect(thirdPartyNotices([meta('fine')], dir)).toContain('Copyright (c) Someone');
      expect(() => thirdPartyNotices([meta('fine', 'copyleft')], dir)).toThrow(/copyleft@1\.0\.0 .*GPL-3\.0/);
      expect(() => thirdPartyNotices([meta('bare')], dir)).toThrow(/bare@1\.0\.0 .*no license file/);
      // Imported but shaken out of the bundle: nothing to pass on.
      const shaken = { outputs: { 'dist/cli.js': { inputs: { 'node_modules/copyleft/index.js': { bytesInOutput: 0 } } } } };
      expect(thirdPartyNotices([meta('fine'), shaken], dir)).not.toContain('copyleft');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
