import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {opening, campus, comparison, alumni, directory, listening, manualClock} from './workbench.js';

test('public shell and route bootstrap include only data needed to choose a seat', async t => {
  const assets = await directory(t);
  const html = await readFile(resolve('viewer', 'index.html'), 'utf8');
  await writeFile(resolve(assets, 'index.html'), html);
  const {origin} = await listening(t, assets);
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/u);
  const markup = await page.text();
  assert.match(markup, /馆藏研学导览台/u);
  assert.equal(markup.includes('/api/leaf'), false);
  const route = await fetch(origin + '/api/trail');
  assert.equal(route.status, 200);
  assert.equal(route.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await route.json(), {
    options: [{id: 'remote', name: '校外演示席'}, {id: 'onsite', name: '到馆演示席'}],
    steps: [], mode: null,
  });
  for (const path of ['/api/step/opening', '/api/leaf/docks/1/1', '/api/leaf/docks/1/1.png', '/api/history', '/api/portfolio']) {
    const result = await fetch(origin + path);
    assert.equal(result.status, 401);
    assert.equal((await result.json()).error, 'not_enrolled');
  }
});

test('protected facsimile requires a verified slot and revalidates for the current seat', async t => {
  const {seat, clock} = await listening(t, 'unused', manualClock());
  const remote = await seat('remote');
  const onsite = await seat('onsite');
  const path = '/api/leaf/campus/1/3.png';
  for (const desk of [remote, onsite]) {
    const denied = await desk.get(path);
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('etag'), null);
    assert.equal((await denied.json()).error, 'not_available');
    const transcript = await desk.get('/api/leaf/campus/1/3');
    assert.equal(transcript.status, 403);
  }
  const catalogue = await remote.get('/api/catalog/campus/1').then(r => r.json());
  assert.equal(catalogue.leaves[2].available, false);
  assert.equal(catalogue.leaves[2].restrictedOriginal, true);
  assert.equal(Object.hasOwn(catalogue.leaves[2], 'paragraphs'), false);

  const board = await onsite.get('/api/slots').then(r => r.json());
  assert.equal(board.slots.length, 4);
  assert.equal(board.access, null);
  assert.equal(board.slots[0].id, 'CB-033-T1');
  const reserved = await onsite.act('reserve', {slotId: 'CB-033-T1'});
  assert.equal(reserved.status, 201);
  assert.equal(reserved.body.status, 'held');
  const heldBoard = await onsite.get('/api/slots').then(r => r.json());
  assert.equal(heldBoard.access.status, 'held');
  assert.equal(heldBoard.access.granted, false);
  assert.equal((await onsite.get(path)).status, 403);

  clock.advance(2 * 60_000);
  const checked = await onsite.act('checkin', {slotId: 'CB-033-T1'});
  assert.equal(checked.status, 201);
  assert.equal(checked.body.status, 'verified');
  assert.equal(checked.body.repeated, false);

  const original = await onsite.get(path);
  assert.equal(original.status, 200);
  assert.equal(original.headers.get('content-type'), 'image/png');
  assert.equal(original.headers.get('vary'), 'Cookie');
  assert.equal(original.headers.get('cache-control'), 'private, no-cache');
  const png = Buffer.from(await original.arrayBuffer());
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 176);
  assert.equal(png.readUInt32BE(20), 230);
  const headers = {'if-none-match': original.headers.get('etag')};
  const conditional = await onsite.get(path, headers);
  assert.equal(conditional.status, 304);
  assert.equal((await conditional.arrayBuffer()).byteLength, 0);
  const denied = await remote.get(path, headers);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('etag'), null);
  assert.equal((await denied.json()).error, 'not_available');
  const transcript = await onsite.get('/api/leaf/campus/1/3').then(r => r.json());
  assert.match(transcript.paragraphs[0], /当面提供/u);
  const catalogueAfter = await onsite.get('/api/catalog/campus/1').then(r => r.json());
  assert.equal(catalogueAfter.leaves[2].available, true);
  assert.equal((await remote.get('/api/leaf/campus/1/3')).status, 403);
  const contested = await remote.act('reserve', {slotId: 'CB-033-T1'});
  assert.equal(contested.status, 409);
  assert.equal(contested.body.error, 'slot_taken');
});

test('edition-specific lookups preserve different text and media', async t => {
  const {seat} = await listening(t, 'unused');
  const publicSeat = await seat('remote');
  const endpoints = ['/api/leaf/docks/1/2', '/api/leaf/docks/2/2'];
  const [old, newer] = await Promise.all(endpoints.map(url => publicSeat.get(url).then(r => r.json())));
  assert.equal(old.accession, newer.accession);
  assert.match(old.paragraphs[0], /每周/u);
  assert.match(newer.paragraphs[0], /月末/u);
  assert.deepEqual([old.version, newer.version], [1, 2]);
  const [oldImg, newImg] = await Promise.all(endpoints.map(url => publicSeat.get(url + '.png')));
  assert.ok(Number(oldImg.headers.get('content-length')) > 1000);
  assert.notEqual(oldImg.headers.get('etag'), newImg.headers.get('etag'));
  assert.notDeepEqual(await oldImg.arrayBuffer(), await newImg.arrayBuffer());
  const invalid = await publicSeat.get('/api/leaf/docks/2/90');
  assert.equal(invalid.status, 404);
  assert.equal((await invalid.json()).error, 'missing');
});

test('HTTP mutations return 200 for an identical receipt and 409 for a stale new operation', async t => {
  const {seat} = await listening(t, 'unused');
  const desk = await seat('remote');
  const initial = await desk.act('mark', opening, 'client-original', 0);
  assert.equal(initial.status, 201);
  assert.equal(initial.body.revision, 1);
  const stale = await desk.act('note', {...opening, paragraph: 1, explanation: '另一个窗口'},
    'parallel-tab-write', 0);
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body.details, {revision: 1});
  const result = await desk.act('note', {...opening, paragraph: 1, explanation: '用最新版本'},
    'parallel-tab-write', 1);
  assert.equal(result.body.revision, 2);
  const recovered = await desk.act('mark', opening, 'client-original', 0);
  assert.deepEqual(recovered, {status: 200, body: {...initial.body, replayed: true}});
  const after = await desk.get('/api/trail').then(r => r.json());
  assert.equal(after.revision, 2);
  const old = await desk.get('/api/trail?revision=1').then(r => r.json());
  assert.equal(old.steps[0].evidence.entries, 0);
  assert.equal(after.steps[0].evidence.entries, 1);
});

test('history follows original notes across edits and removals while a second seat has its own version', async t => {
  const {seat} = await listening(t, 'unused');
  const first = await seat('remote');
  const second = await seat('remote');
  await first.act('mark', opening);
  const original = await first.act('note', {...opening, paragraph: 1, explanation: '第一次研究记录'});
  await first.act('note', {...opening, paragraph: 1, explanation: '重新核对过的内容'});
  const url = '/api/history/opening?revision=' + original.body.revision;
  const edited = await first.get(url).then(r => r.json());
  assert.equal(edited.revision, 2);
  assert.equal(edited.latest, 3);
  assert.equal(edited.notes[0].change, 'edited');
  assert.equal(edited.notes[0].explanation, '第一次研究记录');
  await first.act('remove', {step: 'opening', citation: original.body.citation});
  const removed = await first.get(url).then(r => r.json());
  assert.equal(removed.latest, 4);
  assert.equal(removed.notes[0].change, 'removed');
  assert.equal(removed.notes[0].quote, '借出的旧桌子先放在门厅。');
  const comparison = await first.get('/api/history?revision=2').then(r => r.json());
  assert.equal(comparison.stations[0].changed, 1);
  assert.equal(comparison.stations[0].cited, 1);
  assert.equal(comparison.stations[0].read, 1);
  assert.equal((await second.get(url)).status, 404);
  const blank = await second.get('/api/history/opening').then(r => r.json());
  assert.equal(blank.latest, 0);
  assert.deepEqual(blank.notes, []);
});

test('download uses signed version and rejects unsigned or unrelated seats', async t => {
  const {seat} = await listening(t, 'unused');
  const desk = await seat('remote');
  const separate = await seat('remote');
  assert.equal((await desk.get('/api/portfolio.txt')).status, 404);
  for (const [step, sources] of [['opening', [opening]], ['campus', [campus, comparison]], ['alumni', [alumni]]]) {
    for (const ref of sources) {
      assert.equal((await desk.act('mark', ref)).status, 201);
      assert.equal((await desk.act('note', {...ref, paragraph: 1, explanation: '研学单 · ' + ref.book})).status, 201);
    }
    assert.equal((await desk.act('complete', {step})).status, 201);
  }
  const receipt = await desk.act('issue', {caption: '分席馆藏研学笔记'});
  assert.equal(receipt.status, 201);
  const downloaded = await desk.get('/api/portfolio.txt');
  assert.equal(downloaded.headers.get('cache-control'), 'no-store');
  assert.equal(downloaded.headers.get('content-disposition'), 'attachment; filename="P-001.txt"');
  const text = await downloaded.text();
  assert.match(text, /分席馆藏研学笔记/u);
  assert.match(text, /CB-033 · 第1版 第1页 第1段/u);
  assert.match(text, /AL-027 · 第1版 第1页 第1段/u);
  const campusPart = await desk.get('/api/portfolio/campus').then(r => r.json());
  assert.deepEqual(campusPart.notes.map(note => note.book), ['campus', 'docks']);
  assert.equal(campusPart.from, receipt.body.revision - 1);
  assert.equal((await separate.get('/api/portfolio/campus')).status, 404);
  assert.equal((await desk.get('/api/portfolio.txt?revision=' + campusPart.from)).status, 404);
});

test('invalid query versions and malformed action bodies produce controlled errors', async t => {
  const {origin, seat} = await listening(t, 'unused');
  const desk = await seat('remote');
  for (const invalid of ['-2', '1.2', '1e3', '9007199254740992', 'abc']) {
    const response = await desk.get('/api/trail?revision=' + invalid);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, 'bad_revision');
  }
  for (const [contentType, data, status, code] of [
    ['application/json', '{', 400, 'bad_json'],
    ['application/json', '[1,2]', 400, 'bad_data'],
    ['application/json', JSON.stringify({description: 'a'.repeat(9000)}), 413, 'too_large'],
    ['text/plain', JSON.stringify(opening), 415, 'wrong_type'],
  ]) {
    const response = await fetch(origin + '/api/act/mark', {
      method: 'POST',
      headers: {cookie: desk.cookie, 'x-request': 'malformed-data', 'content-type': contentType},
      body: data,
    });
    assert.equal(response.status, status);
    assert.equal((await response.json()).error, code);
  }
  const state = await desk.get('/api/trail').then(r => r.json());
  assert.equal(state.revision, 0);
  const valid = await desk.act('mark', opening, 'malformed-data', 0);
  assert.equal(valid.status, 201);
});

test('parallel submissions from one revision leave a single winner, and the losing request can be revised', async t => {
  const {seat} = await listening(t, 'unused');
  const desk = await seat('remote');
  const requests = [
    {key: 'parallel-first-tab', reference: opening},
    {key: 'parallel-second-tab', reference: {...opening, page: 2}},
  ];
  const results = await Promise.all(requests.map(request => desk.act('mark', request.reference, request.key, 0)));
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  const winner = results.findIndex(result => result.status === 201);
  const loser = 1 - winner;
  const winning = results[winner].body;
  const view = await desk.get('/api/step/opening').then(r => r.json());
  assert.deepEqual(Object.keys(view.progress.seen), [winning.page]);
  assert.equal(results[loser].body.error, 'stale_revision');
  const retry = await desk.act('mark', requests[loser].reference, requests[loser].key, 1);
  assert.equal(retry.status, 201);
  assert.equal(retry.body.revision, 2);
  const histories = await Promise.all([1, 2].map(revision =>
    desk.get('/api/history?revision=' + revision).then(r => r.json())));
  assert.deepEqual(histories.map(history => history.stations[0].read), [1, 2]);
});

test('past work remains readable with the same initial authorization after going to a later station', async t => {
  const {seat, clock} = await listening(t, 'unused', manualClock());
  const desk = await seat('onsite');
  const before = await desk.get('/api/step/campus?revision=0');
  assert.equal(before.status, 409);
  await desk.act('mark', opening);
  await desk.act('note', {...opening, explanation: '公共阅览室筹办时先设置门厅', paragraph: 1});
  await desk.act('complete', {step: 'opening'});
  await desk.act('reserve', {slotId: 'CB-033-T1'});
  clock.advance(2 * 60_000);
  await desk.act('checkin', {slotId: 'CB-033-T1'});
  const now = await desk.get('/api/step/campus').then(r => r.json());
  assert.equal(now.volumes[0].leaves.at(-1).available, true);
  const archived = await desk.get('/api/history/campus?revision=0').then(r => r.json());
  assert.equal(archived.opened, false);
  assert.equal(archived.latest, 5);
  assert.deepEqual(archived.notes, []);
  const oldLeaf = await desk.get('/api/leaf/campus/1/3.png?revision=0');
  assert.equal(oldLeaf.status, 200);
  assert.ok((await oldLeaf.arrayBuffer()).byteLength > 1000);
});
