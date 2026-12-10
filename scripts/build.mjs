// Bundle Cowait into two self-contained files so it runs straight from a clone,
// with no `npm install` on the user's machine.
import { build } from 'esbuild';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { thirdPartyNotices } from './notices.mjs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

rmSync('dist', { recursive: true, force: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  // The bundled libraries' licenses go in one file instead (dist/THIRD_PARTY_LICENSES.txt, below).
  legalComments: 'none',
  metafile: true,
  logLevel: 'warning',
  // CommonJS dependencies (React) call require(); give the ESM bundle one.
  banner: { js: "import { createRequire as __cowaitRequire } from 'node:module'; const require = __cowaitRequire(import.meta.url);" },
  define: {
    'process.env.NODE_ENV': '"production"',
    // Baked in so a standalone binary (no package.json next to it) knows its version.
    __COWAIT_VERSION__: JSON.stringify(version),
  },
  plugins: [
    {
      // Ink only connects to React DevTools when DEV=true. Cowait never does, so its devtools module
      // (and the WebSocket library it pulls in) is left out of the bundle.
      name: 'stub-devtools',
      setup(b) {
        b.onResolve({ filter: /^react-devtools-core$/ }, () => ({ path: 'react-devtools-core', namespace: 'stub' }));
        b.onResolve({ filter: /^\.\/devtools\.js$/ }, (a) =>
          /[\\/]ink[\\/]build$/.test(a.resolveDir) ? { path: 'ink-devtools', namespace: 'stub' } : undefined);
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export default { initialize() {}, connectToDevTools() {} };' }));
      },
    },
    {
      // With CI or CONTINUOUS_INTEGRATION set, Ink draws nothing until it exits (the panel stays blank).
      // The panel only runs in an interactive terminal, so it is never "in CI": some shells export CI anyway.
      name: 'stub-is-in-ci',
      setup(b) {
        b.onResolve({ filter: /^is-in-ci$/ }, () => ({ path: 'is-in-ci', namespace: 'stub-ci' }));
        b.onLoad({ filter: /.*/, namespace: 'stub-ci' }, () => ({ contents: 'export default false;' }));
      },
    },
  ],
};

// The hook runs on every tool call: keep it tiny and dependency-free.
// __COWAIT_HOOK_ENTRY__ says which bundle may start a hook run on load (see src/hook.ts).
const hook = await build({ ...common, define: { ...common.define, __COWAIT_HOOK_ENTRY__: 'true' }, entryPoints: ['src/hook.ts'], outfile: 'dist/hook.js' });
const cli = await build({ ...common, define: { ...common.define, __COWAIT_HOOK_ENTRY__: 'false' }, entryPoints: ['src/cli.ts'], outfile: 'dist/cli.js' });

// The notices of every library that made it into the bundles. Stops the build (with the bundles
// removed) when one is under a license Cowait cannot ship under MIT, or ships no license text.
try {
  writeFileSync('dist/THIRD_PARTY_LICENSES.txt', thirdPartyNotices([hook.metafile, cli.metafile]));
} catch (e) {
  rmSync('dist', { recursive: true, force: true });
  console.error(e.message);
  process.exit(1);
}
