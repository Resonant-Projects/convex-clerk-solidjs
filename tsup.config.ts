import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformAsync } from '@babel/core';
import type { Plugin } from 'esbuild';
import { defineConfig } from 'tsup';

const srcDir = path.resolve('src');
const rootIndexBase = path.resolve(srcDir, 'index');
const subpathDirs = ['clerk/', 'workos/', 'guards/'];

// Every subpath reads the contexts from the published package root.
const externalizeCorePlugin: Plugin = {
  name: 'externalize-convex-solidjs-core',
  setup(build) {
    build.onResolve({ filter: /^\.\.\/index(\.js)?$/ }, args => {
      const importer = path.relative(srcDir, args.importer).replace(/\\/g, '/');
      if (!subpathDirs.some(prefix => importer.startsWith(prefix))) {
        return;
      }
      const resolved = path
        .resolve(args.resolveDir, args.path)
        .replace(/\.js$/, '');
      if (resolved === rootIndexBase) {
        return { path: '@resonant-projects/convex-solidjs', external: true };
      }
    });
  },
};

const compileSolidDom: Plugin = {
  name: 'compile-solid-dom',
  setup(build) {
    build.onLoad({ filter: /\.tsx$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8');
      const result = await transformAsync(source, {
        filename: path,
        babelrc: false,
        configFile: false,
        plugins: [
          [
            fileURLToPath(import.meta.resolve('@solidjs/babel-plugin')),
            { generate: 'dom' },
          ],
        ],
        presets: [
          [
            fileURLToPath(import.meta.resolve('@babel/preset-typescript')),
            { onlyRemoveTypeImports: true },
          ],
        ],
      });
      if (!result?.code)
        throw new Error(`Solid JSX transform produced no output for ${path}`);
      return { contents: result.code, loader: 'js' };
    });
  },
};

const jsxEntries = {
  'index/index': 'src/index.tsx',
  'clerk/index': 'src/clerk/index.tsx',
  'workos/index': 'src/workos/index.tsx',
};

const external = [
  '@resonant-projects/convex-solidjs',
  'solid-js',
  '@solidjs/web',
  'convex',
  '@resonant-projects/clerk-solidjs',
  '@workos-inc/authkit-js',
  '@solidjs/router',
];

export default defineConfig([
  {
    entry: {
      ...jsxEntries,
      'guards/index': 'src/guards/index.ts',
      'guards/core/index': 'src/guards/core.ts',
    },
    format: ['esm'],
    external,
    target: 'esnext',
    esbuildPlugins: [externalizeCorePlugin, compileSolidDom],
  },
  {
    entry: jsxEntries,
    format: ['esm'],
    external,
    target: 'esnext',
    outExtension: () => ({ js: '.jsx' }),
    esbuildOptions: options => {
      options.jsx = 'preserve';
    },
    esbuildPlugins: [externalizeCorePlugin],
  },
]);
