import assert from 'node:assert/strict';

const T1 = 'CB-033-T1';
const T2 = 'CB-033-T2';
const UTC = (hour, minute = 0) => Date.UTC(2026, 11, 11, hour, minute);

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

// 演练“服务器已提交、响应送达失败/保管席延迟回复”：重试必须沿用同一操作号，
// 并取回与首次响应完全一致的原回执（只产生一次办理结果）。
async function withLostReply(page, action, control) {
  let original;
  const lose = async route => {
    const response = await route.fetch();
    original = await response.json();
    assert.equal(response.status(), 201, await response.text());
    await route.abort('failed');
  };
  await page.route('**/api/act/' + action, lose, {times: 1});
  await control.click();
  const retry = page.getByRole('button', {name: '重新确认'});
  await retry.waitFor({state: 'visible', timeout: 10000});
  const recovered = await clickReceipt(page, retry, action, 200);
  assert.deepEqual(recovered, {...original, replayed: true});
  return recovered;
}

async function waitSlotAccess(page, state) {
  await page.waitForFunction(expected => {
    const el = document.querySelector('[data-slot-access]');
    return Boolean(el && el.dataset.state === expected);
  }, state, {timeout: 15000});
  return page.locator('[data-slot-access]').textContent();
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
      notes: unit.notes.map(({accession, page, version, paragraph, quote, explanation, source, origin}) => ({
        accession, page, version, paragraph, quote, explanation,
        source: source ?? 'public', originSlot: origin?.slotId ?? null,
      })),
    })),
  };
}

// 与浏览器主会话完全独立的 Node 席位（独立 Cookie），用于多人抢约/接手编排。
async function nodeSeat(origin, mode = 'remote') {
  const response = await fetch(origin + '/api/enrol', {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({mode}),
  });
  assert.equal(response.status, 201);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  let revision = 0;
  let sequence = 0;
  const send = async (method, path, data, key, explicitRevision) => {
    const headers = {cookie};
    const payload = data === undefined ? undefined : JSON.stringify({...data, revision: explicitRevision ?? revision});
    if (data !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['x-request'] = key;
    const reply = await fetch(origin + path, {method, headers, body: payload});
    const body = await reply.json();
    if (reply.ok && Number.isSafeInteger(body.revision)) revision = Math.max(revision, body.revision);
    return {status: reply.status, body};
  };
  return {
    cookie,
    get: path => fetch(origin + path, {headers: {cookie}}).then(async reply =>
      ({status: reply.status, json: await reply.json()})),
    act: (name, data, key) => send('POST', '/api/act/' + name, data,
      key ?? ('node-' + (++sequence) + '-' + name + '-' + Math.random().toString(36).slice(2, 10))),
    raw: (name, data, key, rev) => send('POST', '/api/act/' + name, data, key, rev),
  };
}

async function cookieClient(origin, cookie) {
  const get = path => fetch(origin + path, {headers: {cookie}}).then(async reply =>
    ({status: reply.status, json: await reply.json()}));
  const raw = async (name, data, key, revision) => {
    const reply = await fetch(origin + '/api/act/' + name, {
      method: 'POST',
      headers: {cookie, 'content-type': 'application/json', 'x-request': key},
      body: JSON.stringify({...data, revision}),
    });
    return {status: reply.status, body: await reply.json()};
  };
  return {get, raw};
}

async function completeOpeningApi(seat) {
  const mark = await seat.act('mark', {step: 'opening', book: 'docks', version: 1, page: 1});
  assert.equal(mark.status, 201, JSON.stringify(mark.body));
  const note = await seat.act('note', {step: 'opening', book: 'docks', version: 1, page: 1,
    paragraph: 1, explanation: 'API 席位先完成第一站公开材料研学。'});
  assert.equal(note.status, 201, JSON.stringify(note.body));
  const done = await seat.act('complete', {step: 'opening'});
  assert.equal(done.status, 201, JSON.stringify(done.body));
}

export async function trailScenario(page, monitor, origin, clock) {
  const results = {};
  const slot = {};
  results.slot = slot;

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
  const markRecovered = await withLostReply(page, 'mark', tag(page, 'mark'));
  results.recoveredRevision = markRecovered.revision;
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

  // ── 第二站：校园通信原件时段预约台 ──────────────────────────────
  monitor.stage('slot-desk');
  await tap(page, 'step', 'campus');
  await tag(page, 'slot-desk').waitFor({state: 'visible'});
  await tag(page, 'page', 'campus/1/3').waitFor();
  assert.equal(await tag(page, 'page', 'campus/1/3').isDisabled(), true);
  const preDenied = await page.evaluate(async () => (await fetch('/api/leaf/campus/1/3')).status);
  assert.equal(preDenied, 403);
  slot.preReservationOriginalStatus = preDenied;
  const initialBoard = await page.evaluate(async () => (await fetch('/api/slots')).json());
  slot.initialSlotCount = initialBoard.slots.length;
  slot.initialAccess = initialBoard.access;

  // 预约结果送达失败演练：重试同一操作号只产生一次预约。
  monitor.stage('slot-booking');
  const reserveReceipt = await withLostReply(page, 'reserve', tag(page, 'reserve', T1));
  slot.reserve = {status: reserveReceipt.status, replayed: reserveReceipt.replayed};
  const heldText = await waitSlotAccess(page, 'held');
  slot.heldAccess = {
    mentionsSlot: heldText.includes(T1),
    mentionsCheckin: heldText.includes('到场核验'),
    mentionsPublicStudy: heldText.includes('公开通信'),
  };

  // 测量窗口：收到预约结果并看清资格后，只选读一张公开页。
  monitor.stage('slot-public');
  await read(page, 'campus/1/2');
  slot.publicPage = {
    key: 'campus/1/2',
    title: await page.locator('[data-leaf] h3').textContent(),
  };
  await clickReceipt(page, tag(page, 'mark'), 'mark');
  await tap(page, 'compose');
  await page.locator('select[name="paragraph"]').selectOption('1');
  await page.locator('textarea').fill('预约等待期间先读公开通信：午后交流分享各自读过的材料。');
  await clickReceipt(page, page.getByRole('button', {name: '保存笔记'}), 'note');
  await page.waitForSelector('[data-note-source="public"] .origin');
  slot.publicOriginBadge = (await page.locator('[data-note-source="public"] .origin').first().textContent())
    .includes('公开材料');

  // 到场核验（同样演练响应丢失后的重复确认），通过后才开放原件页。
  clock.advance(2 * 60_000); // 虚拟时间 12:02，在 12:08 核验截止前
  monitor.stage('slot-checkin');
  const checkinReceipt = await withLostReply(page, 'checkin', tag(page, 'checkin', T1));
  slot.checkin = {status: checkinReceipt.status, replayed: checkinReceipt.replayed};
  await waitSlotAccess(page, 'verified');
  await page.waitForFunction(() => {
    const control = document.querySelector('[data-page="campus/1/3"]');
    return Boolean(control && !control.disabled);
  }, null, {timeout: 15000});
  slot.page3EnabledAfterCheckin = await tag(page, 'page', 'campus/1/3').isEnabled();

  // 核验后才读取纸本原件（含唯一一次纸本影印请求）并写下原件引文。
  clock.advance(3 * 60_000); // 12:05 记笔记
  monitor.stage('original-reading');
  await read(page, 'campus/1/3');
  const originalQuote = await page.locator('[data-leaf] .paragraphs li').first().textContent();
  assert.match(originalQuote, /当面提供/u);
  await clickReceipt(page, tag(page, 'mark'), 'mark');
  await tap(page, 'compose');
  await page.locator('select[name="paragraph"]').selectOption('1');
  await page.locator('textarea').fill('到场核验后核对纸本原件：讨论记录由保管席当面提供。');
  await clickReceipt(page, page.getByRole('button', {name: '保存笔记'}), 'note');
  await page.waitForSelector('[data-note-source="paper_original"] .origin');
  const originalBadge = await page.locator('[data-note-source="paper_original"] .origin').first().textContent();
  slot.originalOriginBadge = {includesSlot: originalBadge.includes(T1), includesPermit: originalBadge.includes('当时许可')};

  // 替代阅读：补齐另一张公开通信页与公共阅览室对读材料。
  monitor.stage('campus-evidence');
  await evidence(page, 'campus/1/1', 2, '校园投稿有独立的登记次序。');
  assert.equal(await tag(page, 'complete').isDisabled(), true);
  await evidence(page, 'docks/1/2', 1, '公共阅览室用晚间时段补充服务。');
  await finishStation(page, 'campus');
  slot.browserCampusCompleted = true;

  // ── 多席位并发、逾期释放、迟到确认与接手归属（Node 独立会话）──────
  const cookies = await page.context().cookies(origin);
  const aCookie = 'trail_id=' + cookies.find(cookie => cookie.name === 'trail_id').value;
  const A = await cookieClient(origin, aCookie);
  const B = await nodeSeat(origin, 'remote');
  const C = await nodeSeat(origin, 'remote');

  const bT1 = await B.act('reserve', {slotId: T1});
  slot.bT1WhileAVerified = {status: bT1.status, code: bT1.body.error};

  clock.set(UTC(12, 30)); // T2 开始
  const bKey = 'node-b-t2-reserve-key';
  const bT2First = await B.raw('reserve', {slotId: T2}, bKey, 0);
  slot.bT2Reserve = {status: bT2First.status, held: bT2First.body.status === 'held'};
  const bT2Replay = await B.raw('reserve', {slotId: T2}, bKey, 0);
  slot.bT2Replay = {status: bT2Replay.status, replayed: bT2Replay.body.replayed === true};
  assert.deepEqual(bT2Replay.body, {...bT2First.body, replayed: true});

  clock.advance(10 * 60_000); // 12:40，超过 T2 的 12:38 核验截止
  const bBoard = await B.get('/api/slots');
  const t2View = bBoard.json.slots.find(item => item.id === T2);
  slot.t2AfterOverdue = {state: t2View.state, canReserve: t2View.canReserve, released: t2View.lastRelease?.status === 'expired'};
  const bLate = await B.act('checkin', {slotId: T2});
  slot.bLateCheckin = {status: bLate.status, code: bLate.body.error};
  slot.bOriginalAfterLate = (await B.get('/api/leaf/campus/1/3')).status;
  slot.bPublicAlternative = (await B.get('/api/leaf/campus/1/2')).status;

  const cTake = await C.act('reserve', {slotId: T2}); // 12:40 接手
  slot.cTakeoverReserve = cTake.status;
  clock.advance(60_000); // 12:41 核验
  const cCheck = await C.act('checkin', {slotId: T2});
  slot.cCheckin = cCheck.status;
  await completeOpeningApi(C);
  slot.cOriginalLeaf = (await C.get('/api/leaf/campus/1/3')).status;
  assert.equal(slot.cOriginalLeaf, 200);
  const cMark = await C.act('mark', {step: 'campus', book: 'campus', version: 1, page: 3});
  assert.equal(cMark.status, 201, JSON.stringify(cMark.body));
  const cNote = await C.act('note', {step: 'campus', book: 'campus', version: 1, page: 3, paragraph: 1,
    explanation: '接手逾期释放的时段后独立核验原件。'});
  assert.equal(cNote.status, 201, JSON.stringify(cNote.body));
  const cCampus = await C.get('/api/step/campus');
  const cOrig = Object.values(cCampus.json.progress.notes).find(note => note.page === 3);
  slot.cAttribution = {source: cOrig.source, slotId: cOrig.origin.slotId,
    hasReservationId: /^[a-f0-9-]{36}$/u.test(cOrig.origin.reservationId)};

  const aCampus = await A.get('/api/step/campus');
  const aOrig = Object.values(aCampus.json.progress.notes).find(note => note.source === 'paper_original');
  slot.aAttribution = {slotId: aOrig.origin.slotId,
    hasReservationId: /^[a-f0-9-]{36}$/u.test(aOrig.origin.reservationId),
    explanation: aOrig.explanation};
  slot.reservationIdsDiffer = aOrig.origin.reservationId !== cOrig.origin.reservationId;

  // A 的 T1 时段结束后，实时原件查阅资格收回（403），但已核验保存的引文仍在。
  clock.set(UTC(12, 31)); // A 的 T1 已于 12:30 结束
  slot.aOriginalLeafAfterSlotEnd = (await A.get('/api/leaf/campus/1/3')).status;

  // ── 第三站与正式签册：证据归属随签发冻结 ─────────────────────────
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
  assert.match(artifact, /来源：纸本原件 · 时段 CB-033-T1/u);
  assert.match(artifact, /来源：公开材料/u);
  slot.downloadOriginCounts = {
    paper: (artifact.match(/来源：纸本原件/g) || []).length,
    public: (artifact.match(/来源：公开材料/g) || []).length,
  };
  results.download = {name: download.suggestedFilename(), notes: sections.flatMap(unit => unit.notes).length};
  results.packet = normalizePacket(outline, sections);

  const final = await monitor.capture();
  return {results, initial, final};
}
