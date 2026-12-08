/** Recognise test runs in shell commands (Claude's Bash or PowerShell tool) and read their outcome from the output. */

const RUNNERS = new Set(['jest', 'vitest', 'mocha', 'ava', 'pytest', 'py.test', 'tox', 'nox', 'rspec', 'phpunit', 'ctest', 'unittest']);
const WRAPPERS = new Set(['npx', 'bunx', 'uvx', 'time', 'sudo', 'exec', 'env', 'command']);
const RUN_WRAPPERS = new Set(['uv', 'poetry', 'pipenv', 'pdm', 'hatch', 'rye']);
/** Package-manager options that take a value, so `npm -w api test` and `pnpm --filter api test` still read as `test`. */
const VALUE_FLAGS: Record<string, Set<string>> = {
  npm: new Set(['-w', '--workspace', '--prefix']),
  pnpm: new Set(['-F', '--filter', '-C', '--dir']),
  yarn: new Set(['--cwd']),
  bun: new Set(['-F', '--filter', '--cwd']),
};
/** Toolchains whose test command is `<tool> test`. */
const TEST_VERB = new Set(['go', 'dotnet', 'deno', 'swift', 'mix', 'flutter', 'dart']);
const PYTHON = /^python(\d+(\.\d+)?)?(\.exe)?$|^py$/;

/** The words that are not options (nor the values of `valueFlags`). */
function positional(words: string[], valueFlags?: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!words[i].startsWith('-')) out.push(words[i]);
    else if (valueFlags?.has(words[i])) i++;
  }
  return out;
}

function segmentIsTest(segment: string): boolean {
  const w = segment.trim().split(/\s+/).filter(Boolean);
  // Drop leading env assignments and wrappers: `CI=1 npx vitest`, `uv run pytest`, `python -m pytest`.
  for (let guard = 0; guard < 6 && w.length; guard++) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]) || WRAPPERS.has(w[0])) w.shift();
    else if (RUN_WRAPPERS.has(w[0]) && w[1] === 'run') w.splice(0, 2);
    else if ((w[0] === 'pnpm' || w[0] === 'yarn') && (w[1] === 'exec' || w[1] === 'dlx')) w.splice(0, 2);
    else if (w[0] === 'bundle' && w[1] === 'exec') w.splice(0, 2);
    else if (PYTHON.test(w[0]) && w[1] === '-m') w.splice(0, 2);
    else break;
  }
  if (!w.length) return false;
  const cmd = w[0].split(/[\\/]/).pop()!.replace(/\.(cmd|exe|bat)$/i, '');
  const args = w.slice(1).filter((a) => !a.startsWith('-'));
  if (RUNNERS.has(cmd)) return true;
  if (cmd === 'playwright') return args[0] === 'test';
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(cmd)) {
    const a = positional(w.slice(1), VALUE_FLAGS[cmd]);
    if (a[0] === 'test' || a[0] === 't' || a[0]?.startsWith('test:')) return true;
    if (a[0] === 'run') return /^test(\b|:)/.test(a[1] ?? '');
    // pnpm, yarn and bun also run a package's binaries directly: `pnpm vitest`, `yarn jest`.
    return cmd !== 'npm' && RUNNERS.has(a[0] ?? '');
  }
  // Django: `python manage.py test`, `./manage.py test`.
  if (cmd === 'manage.py') return args[0] === 'test';
  if (PYTHON.test(cmd)) return /(^|[\\/])manage\.py$/.test(args[0] ?? '') && args[1] === 'test';
  if (TEST_VERB.has(cmd)) return args[0] === 'test';
  if (cmd === 'cargo') return args[0] === 'test' || args[0] === 'nextest';
  if (cmd === 'make') return args.includes('test') || args.includes('check');
  if (/^mvnw?$/.test(cmd)) return args.includes('test') || args.includes('verify');
  if (/^gradlew?$/.test(cmd)) return args.some((a) => a === 'test' || a === 'check' || a.endsWith(':test'));
  return false;
}

export function isTestCommand(command: string): boolean {
  return command.split(/&&|\|\||;|\||\n/).some(segmentIsTest);
}

const FAIL_PATTERNS: RegExp[] = [
  /\b[1-9]\d*\s+(failed|failing|failures?)\b/i,
  /\b[1-9]\d*\s+errors?\b(?!\s*=\s*0)/i,
  /^\s*FAIL\b/m,
  /^--- FAIL/m,
  /test result: FAILED/,
  /\bFAILED\s*\((failures|errors)=/,
  /^FAILED\b/m,
  /Tests?:\s+[^\n]*\b[1-9]\d* failed/i,
  /BUILD FAILURE/,
  // node --test: `ℹ fail 1` (spec reporter) or `# fail 1` (TAP, when the output is piped).
  /^\s*[ℹ#]\s*fail\s+[1-9]\d*\s*$/m,
  // bun test: ` 1 fail`
  /^\s*[1-9]\d*\s+fail\s*$/m,
];

const PASS_PATTERNS: RegExp[] = [
  /\b\d+\s+(passed|passing)\b/i,
  /test result: ok\b/,
  /^ok\s+\S+/m,
  /^\s*PASS\b/m,
  /^OK(\s*\(|\s*$)/m,
  /\ball tests passed\b/i,
  /BUILD SUCCESS/,
  /Tests?:\s+\d+ passed/i,
  /^\s*[ℹ#]\s*pass\s+[1-9]\d*\s*$/m,
  /^\s*[1-9]\d*\s+pass\s*$/m,
];

export type TestResult = 'pass' | 'fail' | 'unknown';

export function testOutcome(output: string): TestResult {
  if (!output) return 'unknown';
  if (FAIL_PATTERNS.some((r) => r.test(output))) return 'fail';
  if (PASS_PATTERNS.some((r) => r.test(output))) return 'pass';
  return 'unknown';
}
