import { build } from 'esbuild';
import { readFileSync } from 'fs';

const isWatch = process.argv.includes('--watch');
const context = {
  entryPoints: ['main.ts'],
  bundle: true,
  sourcemap: true,
  target: 'es2018',
  outfile: 'main.js',
  external: ['obsidian', 'electron', 'codemirror'],
  format: 'cjs',
  platform: 'browser'
};

async function run() {
  if (isWatch) {
    const ctx = await build({ ...context, watch: true });
    console.log('Watching for changes...');
    return ctx;
  } else {
    await build(context);
    console.log('Build complete.');
  }
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
