import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pack} from '../observatory/pack.js';
import {layoutScore, resourceKind, stageTotals, waterfall} from '../observatory/monitor.js';
import {directory, listening} from './workbench.js';

test('Rollup produces equivalent entry pages with resource boundaries at four user actions', async t => {
  const target = await directory(t);
  const manifest = await pack(target);
  assert.equal(manifest.single.length, 1);
  assert.equal(manifest.single[0].path, 'main.js');
  const renderedSplit = await readFile(resolve(target, 'split', 'index.html'), 'utf8');
  const renderedSingle = await readFile(resolve(target, 'single', 'index.html'), 'utf8');
  assert.equal(renderedSplit, renderedSingle);
  const {origin} = await listening(t, resolve(target, 'split'));
  const main = manifest.split.find(item => item.path === 'main.js');
  assert.equal(main.imports.length, 0);
  assert.ok(main.bytes < manifest.single[0].bytes * .7);
  assert.ok(main.gzipBytes < manifest.single[0].gzipBytes);
  for (const feature of ['reader', 'editor', 'packet-view', 'history', 'slots']) {
    const module = 'viewer/' + feature + '.js';
    assert.ok(manifest.single[0].modules.includes(module));
    assert.equal(main.modules.includes(module), false);
    const entry = manifest.split.find(chunk => chunk.modules.includes(module));
    assert.match(entry.path, /^chunks\//u);
    const asset = await fetch(origin + '/' + entry.path);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(Number(asset.headers.get('content-length')), entry.bytes);
    assert.equal((await asset.arrayBuffer()).byteLength, entry.bytes);
  }
  const emitted = JSON.parse(await readFile(resolve(target, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest, emitted);
});

test('browser report groups units with distinct transfer and timing semantics', () => {
  const kinds = [
    ['/main.js', 'Script', 'javascript'],
    ['/trail.css', 'Stylesheet', 'stylesheet'],
    ['/api/leaf/docks/1/2', 'Fetch', 'transcript'],
    ['/api/leaf/docks/1/2.png', 'Image', 'facsimile'],
    ['/api/portfolio.txt', 'Document', 'portfolio'],
    ['/api/act/complete', 'Fetch', 'workspace'],
  ];
  for (const [path, type, expected] of kinds) assert.equal(resourceKind(path, type), expected);
  const events = [
    {stage: 'first', type: 'javascript', started: 100, wireBytes: 17, status: 200},
    {stage: 'reading', type: 'facsimile', started: 100.1, wireBytes: 22, status: 200},
    {stage: 'reading', type: 'transcript', started: 100.12, wireBytes: 10, status: 200},
    {stage: 'reading', type: 'facsimile', started: 101, wireBytes: 0, failure: 'cancelled'},
  ];
  const stages = stageTotals(events);
  assert.deepEqual(stages.first.categories.javascript, {count: 1, bytes: 17});
  assert.deepEqual(stages.reading.categories.facsimile, {count: 2, bytes: 22});
  assert.equal(stages.reading.bytes, 32);
  assert.deepEqual(waterfall(events).map(row => row.offsetMs), [0, 100, 120, 1000]);
  assert.equal(waterfall(events)[3].failure, 'cancelled');
  assert.equal(layoutScore([]), 0);
  assert.equal(layoutScore([
    {time: 0, score: .02}, {time: 999, score: .01}, {time: 1999, score: .04},
  ]), .04);
  const sustained = [0, 900, 1800, 2700, 3600, 4500].map(time => ({time, score: .015}));
  sustained.push({time: 5001, score: .04});
  assert.ok(Math.abs(layoutScore(sustained) - .09) < .00001);
});
