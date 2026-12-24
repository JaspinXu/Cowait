import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..');

/** The hand-written text a reader sees: the site, the READMEs and docs, the agent notes. */
function textFiles(): string[] {
  const out = ['site/index.html', 'README.md', 'README.zh-CN.md', 'AGENTS.md', 'CHANGELOG.md'];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(md|html|txt)$/.test(e.name)) out.push(rel);
    }
  };
  walk('docs');
  return out.filter((f) => fs.existsSync(path.join(ROOT, f)));
}

describe('hand-written files', () => {
  // A "\b" or "\a" typed into a script's ordinary string turns into an invisible control character:
  // the site's ?lang= links never matched (a backspace inside the regex) and a path lost its letter.
  it('have no stray control characters', () => {
    const found: string[] = [];
    for (const f of textFiles()) {
      const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
      lines.forEach((line, i) => {
        const m = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.exec(line);
        if (m) found.push(`${f}:${i + 1} U+${m[0].charCodeAt(0).toString(16).padStart(4, '0')}`);
      });
    }
    expect(found).toEqual([]);
  });

  it('keeps site/index.html version, Search Console meta and Phone copy in sync', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const html = fs.readFileSync(path.join(ROOT, 'site/index.html'), 'utf8');
    expect(html).toContain(`"softwareVersion": "${pkg.version}"`);
    expect(html).toContain('<meta name="google-site-verification" content="byNBwNOHkV8MMrtGnlXgkOYgme-PBO9kOPEEpE0LF-w">');
    expect(html).not.toContain('就在手机下方');
    expect(html).not.toContain('sit right below it');
  });
});
