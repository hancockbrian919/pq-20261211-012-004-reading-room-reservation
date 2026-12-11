import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {sessions} from '../local/sessions.js';
import {server} from '../local/server.js';
import {instrument, layoutScore, stageTotals, waterfall} from './monitor.js';
import {trailScenario} from './scenario.js';

const viewport = {width: 390, height: 820};
const conditions = {
  cpu: 3,
  network: {latency: 65, downloadThroughput: 220_000, uploadThroughput: 95_000},
};

async function run(browser, variant) {
  const store = sessions(':memory:');
  const running = server(store, resolve('dist', variant));
  running.listen(0, '127.0.0.1');
  await once(running, 'listening');
  const origin = 'http://127.0.0.1:' + running.address().port;
  const context = await browser.newContext({viewport, isMobile: true, hasTouch: true, acceptDownloads: true});
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const monitor = await instrument(context, page, origin, conditions);
    const scenario = await trailScenario(page, monitor, origin);
    assert.deepEqual(errors, []);
    assert.equal(scenario.final.client.width, viewport.width);
    assert.equal(scenario.final.client.scrollWidth, viewport.width);
    return scenario;
  } finally {
    await context.close();
    await new Promise((resolve, reject) => running.close(error => error ? reject(error) : resolve()));
    store.close();
  }
}

function verifyStages(scenario, variant, manifest) {
  const {initial, final} = scenario;
  const chunks = manifest[variant].filter(entry => entry.path !== 'main.js');
  const requests = initial.requests;
  const seen = path => requests.some(request => request.path === path);
  assert.ok(seen('/main.js'));
  assert.ok(seen('/api/trail'));
  assert.ok(requests.every(request => !['transcript', 'facsimile', 'portfolio'].includes(request.type)));
  assert.ok(chunks.every(chunk => !seen('/' + chunk.path)));
  assert.ok(final.requests.some(row => row.stage === 'reading' && row.type === 'transcript' && row.status === 200));
  assert.ok(final.requests.some(row => row.stage === 'reading' && row.type === 'facsimile' && row.status === 200));
  for (const [prefix, stage] of [['reader', 'reading'], ['editor', 'first-note'], ['packet-view', 'portfolio'], ['history', 'history']]) {
    if (variant === 'single') continue;
    const chain = chunks.find(chunk => chunk.modules.includes('viewer/' + prefix + '.js'));
    assert.ok(chain, prefix + ' 应有独立入口');
    assert.ok(final.requests.find(row => row.path === '/' + chain.path && row.stage === stage), stage);
  }
  return {
    initial: stageTotals(initial.requests).initial,
    stages: stageTotals(final.requests),
    timings: {start: initial.times, completed: final.times, paints: initial.client.paints},
    layout: {width: final.client.width, score: layoutScore(final.client.shifts)},
    outcomes: scenario.results,
    requests: waterfall(final.requests),
  };
}

const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
const browser = await chromium.launch({args: ['--no-sandbox', '--disable-dev-shm-usage']});
try {
  const single = verifyStages(await run(browser, 'single'), 'single', manifest);
  const split = verifyStages(await run(browser, 'split'), 'split', manifest);
  assert.deepEqual(split.outcomes, single.outcomes);
  assert.ok(split.initial.categories.javascript.bytes < single.initial.categories.javascript.bytes * .7);
  assert.ok(split.layout.score <= .1 && single.layout.score <= .1);
  const report = {browser: browser.version(), viewport, conditions, single, split};
  if (process.env.TRAIL_REPORT_DIR) {
    const output = resolve(process.env.TRAIL_REPORT_DIR);
    await mkdir(output, {recursive: true});
    await writeFile(resolve(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n');
  }
  const {requests: singleRequests, ...singleSummary} = single;
  const {requests: splitRequests, ...splitSummary} = split;
  console.log(JSON.stringify({
    ...report, single: singleSummary, split: splitSummary,
    observedRequests: {single: singleRequests.length, split: splitRequests.length},
  }, null, 2));
} finally {
  await browser.close();
}
