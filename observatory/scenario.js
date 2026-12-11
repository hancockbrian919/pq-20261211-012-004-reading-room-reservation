import assert from 'node:assert/strict';

const tag = (page, field, value) => page.locator('[data-' + field + (value ? '="' + value + '"' : '') + ']');

async function tap(page, field, value) {
  await tag(page, field, value).click();
}

async function read(page, key) {
  await tap(page, 'page', key);
  await page.waitForFunction(() => document.querySelector('[data-leaf] img')?.naturalWidth === 176);
}

async function clickReceipt(page, control, action, status = 201) {
  const response = page.waitForResponse(item => item.url().endsWith('/api/act/' + action));
  await control.click();
  const reply = await response;
  assert.equal(reply.status(), status, await reply.text());
  const result = await reply.json();
  await page.waitForFunction(() => document.getElementById('announcement').textContent.includes('办理完成。')
    || document.getElementById('announcement').textContent.includes('已确认原办理结果。'));
  return result;
}

async function evidence(page, key, paragraph, explanation) {
  await read(page, key);
  await clickReceipt(page, tag(page, 'mark'), 'mark');
  await tap(page, 'compose');
  await page.locator('select[name="paragraph"]').selectOption(String(paragraph));
  await page.locator('textarea').fill(explanation);
  await clickReceipt(page, page.getByRole('button', {name: '保存笔记'}), 'note');
}

async function markWithLostReply(page) {
  let original;
  const lose = async route => {
    const response = await route.fetch();
    original = await response.json();
    assert.equal(response.status(), 201);
    await route.abort('failed');
  };
  await page.route('**/api/act/mark', lose, {times: 1});
  await tap(page, 'mark');
  const retry = page.getByRole('button', {name: '重新确认'});
  await retry.waitFor({state: 'visible'});
  const recovered = await clickReceipt(page, retry, 'mark', 200);
  assert.deepEqual(recovered, {...original, replayed: true});
  return recovered.revision;
}

async function finishStation(page, id) {
  await clickReceipt(page, tag(page, 'complete'), 'complete');
  await page.waitForFunction(step =>
    document.querySelector('[data-progress="' + step + '"]')?.textContent === '已完成', id);
}

function normalizePacket(outline, sections) {
  return {
    caption: outline.caption, seat: outline.mode, revision: outline.from,
    stations: sections.map(unit => ({
      id: unit.id, sources: unit.sources,
      notes: unit.notes.map(({accession, page, version, paragraph, quote, explanation}) =>
        ({accession, page, version, paragraph, quote, explanation})),
    })),
  };
}

export async function trailScenario(page, monitor, origin) {
  const results = {};
  await page.goto(origin, {waitUntil: 'load'});
  await tag(page, 'seat', 'remote').waitFor({state: 'visible'});
  const initial = await monitor.capture();
  monitor.stage('enrolment');
  await tap(page, 'seat', 'remote');
  await tag(page, 'step', 'opening').waitFor({state: 'visible'});
  assert.equal(await tag(page, 'step', 'campus').isDisabled(), true);
  const premature = await page.evaluate(async () => (await fetch('/api/step/campus')).json());
  assert.equal(premature.error, 'needs_prerequisite');
  results.prerequisite = premature.error;

  monitor.stage('reading');
  await tap(page, 'step', 'opening');
  await read(page, 'docks/1/1');
  monitor.stage('first-note');
  results.recoveredRevision = await markWithLostReply(page);
  await tap(page, 'compose');
  await page.locator('textarea').fill('旧桌先用于门厅的临时服务。');
  await clickReceipt(page, page.getByRole('button', {name: '保存笔记'}), 'note');
  await finishStation(page, 'opening');

  monitor.stage('history');
  await tap(page, 'history');
  await tag(page, 'history-revision', '3').waitFor();
  await page.getByRole('button', {name: '前一版'}).click();
  await tag(page, 'history-revision', '2').waitFor();
  await tap(page, 'history-step', 'opening');
  await page.getByText('旧桌先用于门厅的临时服务。').waitFor();
  results.history = {revision: 2, stillCited: true};

  monitor.stage('comparison');
  await tap(page, 'step', 'campus');
  await tag(page, 'page', 'campus/1/3').waitFor();
  assert.equal(await tag(page, 'page', 'campus/1/3').isDisabled(), true);
  const forbidden = await page.evaluate(async () => (await fetch('/api/leaf/campus/1/3')).status);
  assert.equal(forbidden, 403);
  results.remoteRestricted = forbidden;
  await evidence(page, 'campus/1/2', 1, '午后交流侧重分享同学读到的材料。');
  assert.equal(await tag(page, 'complete').isDisabled(), true);
  await evidence(page, 'campus/1/1', 2, '校园投稿有独立的登记次序。');
  assert.equal(await tag(page, 'complete').isDisabled(), true);
  results.singleVolumeInsufficient = true;
  await evidence(page, 'docks/1/2', 1, '公共阅览室用晚间时段补充服务。');
  await finishStation(page, 'campus');

  monitor.stage('alumni');
  await tap(page, 'step', 'alumni');
  await evidence(page, 'alumni/1/1', 2, '整理时保留尚未完成的推论。');
  await finishStation(page, 'alumni');

  monitor.stage('portfolio');
  await tap(page, 'packet');
  await page.locator('input[name="caption"]').fill('走读港城研学记录');
  await clickReceipt(page, page.getByRole('button', {name: '签发完成册'}), 'issue');
  await tag(page, 'caption').waitFor();
  const outline = await page.request.get(origin + '/api/portfolio').then(response => response.json());
  const sections = [];
  for (const {id} of outline.stations) {
    const received = page.waitForResponse(item => item.url().endsWith('/api/portfolio/' + id));
    await tap(page, 'section', id);
    const reply = await received;
    sections.push(await reply.json());
    await page.getByRole('blockquote').last().waitFor();
  }
  const downloading = page.waitForEvent('download');
  await page.getByRole('link', {name: '下载完成册'}).click();
  const download = await downloading;
  const stream = await download.createReadStream();
  const parts = [];
  for await (const part of stream) parts.push(part);
  const artifact = Buffer.concat(parts).toString();
  assert.equal(download.suggestedFilename(), 'P-001.txt');
  assert.match(artifact, /TC-018 · 第1版 第1页 第1段/u);
  assert.match(artifact, /在整理旧稿时保留未完成的推论/u);
  results.download = {name: download.suggestedFilename(), notes: sections.flatMap(unit => unit.notes).length};
  results.packet = normalizePacket(outline, sections);
  const final = await monitor.capture();
  return {results, initial, final};
}
