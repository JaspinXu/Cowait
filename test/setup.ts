import { afterEach } from 'vitest';
import { cleanup } from 'ink-testing-library';
import { unmountAll } from './render.js';

// A test that fails halfway leaves its panel mounted, still polling the data folder: unmount every
// panel after each test, so one failure stays one failure.
afterEach(() => {
  cleanup();
  unmountAll();
});
