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
    // `timeout 8 npx vitest --watch`: drop the wrapper, its options and the duration.
    else if (w[0] === 'timeout') {
      w.shift();
      while (w.length && (w[0].startsWith('-') || /^\d+(\.\d+)?[smhd]?$/.test(w[0]))) w.shift();
    }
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
  // Node's built-in runner: `node --test`, `node --test-reporter=spec --test dir`.
  // Only node's own options count: in `node script.js --test` the flag belongs to the script.
  if (cmd === 'node') {
    const args = w.slice(1);
    const script = args.findIndex((a) => !a.startsWith('-'));
    return (script === -1 ? args : args.slice(0, script)).includes('--test');
  }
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

/** Nothing but tests (and getting to their folder): how such a command ends is how the tests ended. */
export function onlyTests(command: string): boolean {
  const parts = command.split(/&&|\|\||;|\||\n/).filter((x) => x.trim() && !/^\s*cd\s/.test(x));
  return parts.length > 0 && parts.every(segmentIsTest);
}

/** "2 errors", "1 failed": in a summary it is the result; in a test's name or a log line it is not. */
const FAIL_COUNT = String.raw`[1-9]\d*\s+(?:tests?\s+)?(?:failed|failing|failures?|errors?)\b`;
const PASS_COUNT = String.raw`\d+\s+(?:passed|passing)\b`;

const FAIL_PATTERNS: RegExp[] = [
  // A line that starts with counts: `1 failing`, `3 examples, 1 failure`, `== 1 error in 0.5s ==`,
  // ` Tests  1 failed | 4 passed`, `web:test: 1 failing` (a monorepo runner's prefix).
  new RegExp(String.raw`^[\s=]*(?:\S*test\S*:\s+)?(?:(?:tests?|errors?|test files|(?:test )?suites):?\s+)?(?:\d+\s+[a-z ]+[,;|]\s*)*${FAIL_COUNT}`, 'im'),
  // Failures counted next to passes, wherever on the line.
  new RegExp(`${PASS_COUNT}[^\\n]*[,;|(]\\s*${FAIL_COUNT}|${FAIL_COUNT}\\s*[,;|][^\\n]*${PASS_COUNT}`, 'i'),
  /^\s*FAIL\b/m,
  /^--- FAIL/m,
  /test result: FAILED/,
  // TAP (node --test-reporter=tap, vitest/mocha --reporter tap)
  /^\s*not ok\b/m,
  // mocha: a file that throws while loading prints no summary line
  /Exception during run:/,
  // node --test-reporter=dot (no counts, only a "Failed tests:" section)
  /^Failed tests:/m,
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
  /\b[1-9]\d*\s+(passed|passing)\b/i,
  /test result: ok\b/,
  /^ok\s+\S+/m,
  /^\s*PASS\b/m,
  /^OK(\s*\(|\s*$)/m,
  /\ball tests passed\b/i,
  /BUILD SUCCESS/,
  /Tests?:\s+[1-9]\d* passed/i,
  // pytest -qq: only the progress line, `..s.  [100%]`
  /^[.sx]*\.[.sx]*\s+\[100%\]\s*$/m,
  /^\s*[ℹ#]\s*pass\s+[1-9]\d*\s*$/m,
  /^\s*[1-9]\d*\s+pass\s*$/m,
];

const ANY_FAIL_COUNT = new RegExp(String.raw`\b${FAIL_COUNT}`, 'i');

export type TestResult = 'pass' | 'fail' | 'unknown';

export function testOutcome(text: string): TestResult {
  if (!text) return 'unknown';
  // Colours would hide where a line starts.
  const output = text.replace(/\x1b\[[\d;]*m/g, '');
  if (FAIL_PATTERNS.some((r) => r.test(output))) return 'fail';
  // unittest: `Ran 0 tests` or every test skipped still ends in `OK`.
  const ran = /^Ran (\d+) tests? in/m.exec(output);
  if (ran) {
    const skipped = /^OK \(skipped=(\d+)\)/m.exec(output);
    if (ran[1] === '0' || (skipped && skipped[1] === ran[1])) return 'unknown';
  }
  if (PASS_PATTERNS.some((r) => r.test(output))) return 'pass';
  // Nothing says it passed: a count of failures anywhere is the best there is to go by.
  return ANY_FAIL_COUNT.test(output) ? 'fail' : 'unknown';
}
