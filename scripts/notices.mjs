// The licenses of the libraries Cowait bundles. Their code ships inside dist/cli.js (and the
// standalone executables built from it), and MIT, ISC and BSD all ask that their notice go along
// with every copy: build.mjs writes dist/THIRD_PARTY_LICENSES.txt from esbuild's metafile, and
// compile.mjs adds the Bun runtime for the release.
import fs from 'node:fs';
import path from 'node:path';

/**
 * Licenses a bundled library may be under. Anything else stops the build, so a copyleft library
 * (GPL, AGPL …) cannot slip into Cowait's MIT bundle with a new dependency. Apache-2.0 is fine:
 * its NOTICE file, if any, is copied along with its license.
 */
export const ALLOWED = ['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD'];

/** Packages that ship no license file: the copyright line from their sources, under the MIT text. */
const COPYRIGHT = {
  'yoga-layout': 'Copyright (c) Meta Platforms, Inc. and affiliates.',
};

/** An SPDX expression like "MIT", "(MIT OR CC0-1.0)" or "MIT AND ISC": may it be bundled? */
export function licenseAllowed(expr) {
  if (typeof expr !== 'string' || !expr.trim()) return false;
  const s = expr.replace(/[()]/g, ' ').trim();
  if (/\bOR\b/.test(s)) return s.split(/\s+OR\s+/).some((x) => licenseAllowed(x));
  return s.split(/\s+AND\s+/).every((x) => ALLOWED.includes(x.trim()));
}

const RULE = '='.repeat(80);

function repoUrl(p) {
  const raw = typeof p.repository === 'string' ? p.repository : p.repository?.url;
  if (!raw) return '';
  if (/^[\w.-]+\/[\w.-]+$/.test(raw)) return `https://github.com/${raw}`;
  return raw
    .replace(/^git\+/, '')
    .replace(/^git@github\.com:/, 'https://github.com/')
    .replace(/^(git|ssh):\/\/(git@)?github\.com\//, 'https://github.com/')
    .replace(/^github:/, 'https://github.com/')
    .replace(/\.git$/, '');
}

/** The package folders whose code made it into an output, from esbuild metafiles. */
function bundledPackages(metafiles) {
  const dirs = new Set();
  for (const meta of metafiles) {
    for (const out of Object.values(meta.outputs)) {
      for (const [file, info] of Object.entries(out.inputs)) {
        if (!info.bytesInOutput) continue; // imported but shaken out entirely
        const m = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file);
        if (m) dirs.add(m[1]);
      }
    }
  }
  return [...dirs];
}

/**
 * The text of dist/THIRD_PARTY_LICENSES.txt for the packages in these metafiles. Throws when one is
 * under a license that is not allowed, or ships no license text Cowait could pass on.
 */
export function thirdPartyNotices(metafiles, root = '.') {
  const mit = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const pkgs = bundledPackages(metafiles).map((dir) => {
    const p = JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'), 'utf8'));
    const license = typeof p.license === 'string' ? p.license : (p.license ?? p.licenses?.[0])?.type;
    if (!licenseAllowed(license)) {
      throw new Error(`${p.name}@${p.version} is bundled into dist/ but its license is "${license}". Allowed: ${ALLOWED.join(', ')} (scripts/notices.mjs).`);
    }
    const files = fs.readdirSync(path.join(root, dir)).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f)).sort((a, b) => {
      const rank = (f) => (/^notice/i.test(f) ? 1 : 0); // the license first, then its NOTICE
      return rank(a) - rank(b) || a.localeCompare(b);
    });
    let text = files.map((f) => fs.readFileSync(path.join(root, dir, f), 'utf8').replace(/\r\n?/g, '\n').trim()).join('\n\n');
    if (!text && COPYRIGHT[p.name] && license === 'MIT') text = mit.replace(/^Copyright .*$/m, COPYRIGHT[p.name]).trim();
    if (!text) {
      throw new Error(`${p.name}@${p.version} is bundled into dist/ but ships no license file: add its copyright line to COPYRIGHT in scripts/notices.mjs.`);
    }
    return { name: p.name, version: p.version, license, url: repoUrl(p), text };
  });
  pkgs.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version, undefined, { numeric: true }));
  const width = Math.max(...pkgs.map((p) => `${p.name} ${p.version}`.length));
  return [
    'Third-party licenses',
    '',
    'Cowait is MIT licensed (see LICENSE). dist/cli.js, and the standalone executables built from it,',
    `also contain the ${pkgs.length} open-source packages below. Each keeps its own license; the texts follow.`,
    'Written by scripts/build.mjs: do not edit.',
    '',
    ...pkgs.map((p) => `  ${`${p.name} ${p.version}`.padEnd(width)}  ${p.license}`),
    '',
    ...pkgs.flatMap((p) => [RULE, `${p.name} ${p.version} (${p.license})`, ...(p.url ? [p.url] : []), '-'.repeat(80), '', p.text, '']),
  ].join('\n');
}

/** What the standalone executables add: the Bun runtime they are compiled with. */
export const BUN_NOTICE = [
  RULE,
  'Bun runtime (in the standalone executables only)',
  'https://github.com/oven-sh/bun',
  '-'.repeat(80),
  '',
  'Each cowait-<os>-<arch> executable is dist/cli.js compiled with `bun build --compile`, so it also',
  'contains the Bun runtime. Bun itself is MIT licensed. It statically links JavaScriptCore and WebKit,',
  'which are under the GNU Lesser General Public License version 2 (LGPL-2), and other libraries under',
  'their own licenses. The list, their licenses and the source of the WebKit that Bun links:',
  'https://bun.com/docs/project/license',
  '',
  'LGPL-2 lets you swap in your own build of the library. Build Bun with a changed JavaScriptCore as that',
  'page describes, then compile Cowait with it from the source of this release',
  '(https://github.com/JaspinXu/Cowait, the tag of the same version):',
  '',
  '  npm ci && node scripts/build.mjs && <your bun> build dist/cli.js --compile --outfile cowait',
  '',
].join('\n');
