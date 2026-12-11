import {copyFile, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {rollup} from 'rollup';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function pack(target = resolve(root, 'dist')) {
  const bundle = await rollup({input: resolve(root, 'viewer/main.js')});
  const manifest = {};
  try {
    for (const variant of ['single', 'split']) {
      const directory = resolve(target, variant);
      await rm(directory, {recursive: true, force: true});
      await mkdir(directory, {recursive: true});
      const {output} = await bundle.write({
        dir: directory,
        format: 'es',
        entryFileNames: 'main.js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        inlineDynamicImports: variant === 'single',
      });
      for (const name of ['index.html', 'trail.css']) {
        await copyFile(resolve(root, 'viewer', name), resolve(directory, name));
      }
      manifest[variant] = [];
      for (const entry of output) {
        if (entry.type !== 'chunk') continue;
        const source = await readFile(resolve(directory, entry.fileName));
        manifest[variant].push({
          path: entry.fileName,
          bytes: source.length,
          gzipBytes: gzipSync(source).length,
          imports: entry.imports,
          deferred: entry.dynamicImports,
          modules: Object.keys(entry.modules).map(path => path.slice(root.length)),
        });
      }
    }
  } finally {
    await bundle.close();
  }
  await writeFile(resolve(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await pack();
  console.log('构建完成', (await readdir(resolve(root, 'dist'))).join(', '));
}
