import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    // The UI tests press keys into a live Ink app. On slow CI machines (Windows, Node 20 most of all)
    // a key can now and then reach a screen before its handler is attached (docs/pitfalls.md, 17),
    // so CI tries a failed test up to twice more. Locally there is no retry: a timing bug shows up.
    retry: process.env.CI ? 2 : 0,
    // install() and doctor ask `claude --version`: tests never start the real claude ("unknown" here).
    // Which coding agents are installed here must not change a test either: Claude Code only, unless it says so.
    env: { COWAIT_CLAUDE_VERSION: 'unknown', COWAIT_TOOLS: 'claude' },
  },
});
