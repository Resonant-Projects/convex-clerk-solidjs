import path from 'node:path';
import type { Plugin } from 'esbuild';
import { defineConfig } from 'tsup';
import * as preset from 'tsup-preset-solid';

const srcDir = path.resolve('src');
const rootIndexBase = path.resolve(srcDir, 'index');
const subpathDirs = ['clerk/', 'workos/', 'guards/'];

/**
 * Keep core contexts shared across subpath exports by rewriting internal
 * `../index.js` imports from subpath modules to the external package root.
 */
const externalizeCorePlugin: Plugin = {
  name: 'externalize-convex-solidjs-core',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/index(\.js)?$/ }, args => {
      const relImporter = path
        .relative(srcDir, args.importer)
        .replace(/\\/g, '/');
      if (!subpathDirs.some(prefix => relImporter.startsWith(prefix))) {
        return undefined;
      }
      const resolvedBase = path
        .resolve(args.resolveDir, args.path)
        .replace(/\.(js|jsx|ts|tsx)$/, '');
      if (resolvedBase === rootIndexBase) {
        return {
          path: '@resonant-projects/convex-solidjs',
          external: true,
        };
      }
      return undefined;
    });
  },
};

const presetOptions: preset.PresetOptions = {
  entries: [
    {
      entry: 'src/index.tsx',
    },
    {
      name: 'clerk',
      entry: 'src/clerk/index.tsx',
    },
    {
      name: 'workos',
      entry: 'src/workos/index.tsx',
    },
    {
      name: 'guards',
      entry: 'src/guards/index.ts',
    },
    {
      name: 'guards/core',
      entry: 'src/guards/core.ts',
    },
  ],
  esbuild_plugins: [externalizeCorePlugin],
  drop_console: false,
  cjs: false,
};

export default defineConfig(config => {
  const watching = !!config.watch;
  const parsed = preset.parsePresetOptions(presetOptions, watching);
  const tsupOptions = preset.generateTsupOptions(parsed);

  return tsupOptions.map(d => ({
    ...d,
    // Declarations are emitted by `tsc -p tsconfig.build.json` (TypeScript 7)
    // after tsup runs; tsup's own dts step needs the TypeScript 6 compiler API.
    dts: false,
    splitting: false,
    external: [
      ...(Array.isArray(d.external) ? d.external : []),
      '@resonant-projects/convex-solidjs',
      'solid-js',
      'solid-js/web',
      'solid-js/store',
      'convex',
      /^convex\//,
      '@resonant-projects/clerk-solidjs',
      /^@resonant-projects\/clerk-solidjs\//,
      '@workos-inc/authkit-js',
      '@solidjs/router',
    ],
  }));
});
