import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sessions} from '../local/sessions.js';
import {downloadable} from '../portfolio/packet.js';
import {manualClock, direct, completeOpening, campus, comparison, alumni, listening} from './workbench.js';

const T1 = 'CB-033-T1';
const T2 = 'CB-033-T2';
const T3 = 'CB-033-T3';
const UTC = (hour, minute = 0) => Date.UTC(2026, 11, 11, hour, minute);

function slotStore(t, start = UTC(12, 0)) {
  const clock = manualClock(start);
  const store = sessions(':memory:', clock);
  t.after(() => store.close());
  return {clock, store};
}

test('同一时段只有一个活跃预约，同一操作号重试只取回原回执', t => {
  const {clock, store} = slotStore(t);
  const a = direct(store, 'remote');
  const b = direct(store, 'onsite');

  const first = a.act('reserve', {slotId: T1});
  assert.equal(first.revision, 1);
  assert.equal(first.status, 'held');
  assert.equal(first.reservation.slotId, T1);
  assert.equal(first.replayed, false);

  const replay = store.perform(a.id, 'reserve', 'local-0001', {slotId: T1, revision: 0});
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay, {...first, replayed: true});

  assert.throws(() => b.act('reserve', {slotId: T1}), error =>
    error.code === 'slot_taken' && error.details.slotId === T1);
  assert.throws(() => a.act('reserve', {slotId: T2}), {code: 'already_reserved'});

  const board = store.slots.snapshot(a.id, clock.now());
  const t1 = board.slots.find(slot => slot.id === T1);
  assert.equal(t1.state, 'held-mine');
  assert.equal(t1.canCheckIn, true);
  assert.equal(board.access.status, 'held');
  assert.equal(board.access.granted, false);
  assert.equal(store.slots.grantForSeat(a.id, clock.now()), null);
});

test('逾期释放后迟到核验被拒，接手者核验后取得原件资格', t => {
  const {clock, store} = slotStore(t);
  const a = direct(store);
  a.act('reserve', {slotId: T1}); // 12:00 预约，核验截止 12:08

  clock.advance(9 * 60_000); // 12:09 已逾期
  assert.throws(() => a.act('checkin', {slotId: T1}), {code: 'slot_expired'});

  const board = store.slots.snapshot(a.id, clock.now());
  const t1 = board.slots.find(slot => slot.id === T1);
  assert.equal(t1.claim, null);
  assert.equal(t1.state, 'released');
  assert.equal(t1.lastRelease.status, 'expired');
  assert.equal(t1.canReserve, true);
  assert.equal(store.slots.grantForSeat(a.id, clock.now()), null);

  const b = direct(store);
  const takeover = b.act('reserve', {slotId: T1}); // 12:09 接手，短宽限至 12:11
  assert.equal(takeover.status, 'held');
  clock.advance(60_000); // 12:10 到场
  const checked = b.act('checkin', {slotId: T1});
  assert.equal(checked.status, 'verified');
  assert.equal(store.slots.grantForSeat(b.id, clock.now()).slotId, T1);

  const repeated = b.act('checkin', {slotId: T1});
  assert.equal(repeated.repeated, true);
  assert.equal(b.read().revision, checked.revision + 1);

  assert.throws(() => a.act('checkin', {slotId: T1}), {code: 'slot_expired'});
});

test('已核验原件引文带时段归属，时段交接后仍属于原读者且不传给他人', t => {
  const {clock, store} = slotStore(t);
  const a = direct(store, 'remote');
  completeOpening(a);
  a.act('reserve', {slotId: T1});
  clock.advance(2 * 60_000); // 12:02 核验
  a.act('checkin', {slotId: T1});
  a.cite({...campus, page: 3}, 'A 在许可时段核对的原件笔记', 1);
  const aNote = a.read().progress.campus.notes['campus/1/3/1'];
  assert.equal(aNote.source, 'paper_original');
  assert.equal(aNote.origin.kind, 'paper_original');
  assert.equal(aNote.origin.slotId, T1);
  assert.match(aNote.origin.reservationId, /^[a-f0-9-]{36}$/u);
  const aReservationId = aNote.origin.reservationId;

  clock.set(UTC(12, 31)); // T1 已结束（12:30）
  assert.throws(() => a.act('note', {
    step: 'campus', book: 'campus', version: 1, page: 3, paragraph: 2, explanation: '时段结束后的新引文',
  }), {code: 'not_available'});
  assert.equal(a.read().progress.campus.notes['campus/1/3/1'].explanation,
    'A 在许可时段核对的原件笔记');

  const b = direct(store, 'remote');
  completeOpening(b);
  clock.set(UTC(12, 30)); // T2 开始
  b.act('reserve', {slotId: T2});
  clock.advance(2 * 60_000); // 12:32 核验
  b.act('checkin', {slotId: T2});
  b.cite({...campus, page: 3}, 'B 在接手时段独立核对的原件笔记', 1);
  const bNote = b.read().progress.campus.notes['campus/1/3/1'];
  assert.equal(bNote.source, 'paper_original');
  assert.equal(bNote.origin.slotId, T2);
  assert.notEqual(bNote.origin.reservationId, aReservationId);
  assert.equal(a.read().progress.campus.notes['campus/1/3/1'].explanation,
    'A 在许可时段核对的原件笔记');
  assert.equal(b.read().progress.campus.notes['campus/1/3/1'].explanation,
    'B 在接手时段独立核对的原件笔记');

  a.cite(comparison, 'A 的公开对读笔记');
  a.act('complete', {step: 'campus'});
  a.cite(alumni, 'A 的校友著作笔记', 2);
  a.act('complete', {step: 'alumni'});
  a.act('issue', {caption: 'A 的正式签册'});
  const packet = a.read().portfolio;
  const campusSection = packet.sections.find(section => section.id === 'campus');
  const original = campusSection.notes.find(note => note.page === 3);
  assert.equal(original.origin.slotId, T1);
  assert.equal(original.origin.reservationId, aReservationId);
  assert.ok(!campusSection.notes.some(note => note.explanation.includes('B 在接手')));
  const text = downloadable(packet);
  assert.match(text, /来源：纸本原件 · 时段 CB-033-T1/u);
  assert.doesNotMatch(text, /CB-033-T2/u);
  assert.match(text, /来源：公开材料/u);
});

test('HTTP 时段台：并发抢约唯一胜出、逾期链与公开替代阅读正确', async t => {
  const {seat, clock} = await listening(t, 'unused', manualClock());
  const a = await seat('remote');
  const b = await seat('remote');

  const board0 = await a.get('/api/slots').then(response => response.json());
  assert.deepEqual(board0.slots.map(slot => slot.id), [T1, T2, T3, 'CB-033-T4']);
  assert.equal(board0.access, null);

  const key = 'http-slot-a-reserve-001';
  const first = await a.act('reserve', {slotId: T1}, key, 0);
  assert.equal(first.status, 201);
  const replay = await a.act('reserve', {slotId: T1}, key, 0);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replayed, true);
  assert.deepEqual(replay.body, {...first.body, replayed: true});

  const clash = await b.act('reserve', {slotId: T1});
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error, 'slot_taken');

  clock.advance(2 * 60_000);
  const checked = await a.act('checkin', {slotId: T1});
  assert.equal(checked.status, 201);
  const original = await a.get('/api/leaf/campus/1/3');
  assert.equal(original.status, 200);
  assert.match((await original.json()).paragraphs[0], /当面提供/u);
  assert.equal((await b.get('/api/leaf/campus/1/3')).status, 403);
  const publicPage = await b.get('/api/leaf/campus/1/2');
  assert.equal(publicPage.status, 200);
  assert.match((await publicPage.json()).paragraphs[0], /午后/u);

  clock.set(UTC(12, 30));
  const bT2 = await b.act('reserve', {slotId: T2});
  assert.equal(bT2.status, 201);
  clock.advance(10 * 60_000);
  const late = await b.act('checkin', {slotId: T2});
  assert.equal(late.status, 409);
  assert.equal(late.body.error, 'slot_expired');
  assert.equal((await b.get('/api/leaf/campus/1/3')).status, 403);

  const c = await seat('onsite');
  const takeover = await c.act('reserve', {slotId: T2});
  assert.equal(takeover.status, 201);
  clock.advance(60_000);
  const cCheckin = await c.act('checkin', {slotId: T2});
  assert.equal(cCheckin.status, 201);
  const cImage = await c.get('/api/leaf/campus/1/3.png');
  assert.equal(cImage.status, 200);
  assert.equal(cImage.headers.get('content-type'), 'image/png');

  const unknown = await a.act('reserve', {slotId: 'NOPE'});
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error, 'missing');
});

test('两个请求并发预约同一时段时只有一个 201', async t => {
  const {seat} = await listening(t, 'unused', manualClock());
  const [a, b] = await Promise.all([seat('remote'), seat('remote')]);
  const [ra, rb] = await Promise.all([
    a.act('reserve', {slotId: T3}, 'race-a-key-0001', 0),
    b.act('reserve', {slotId: T3}, 'race-b-key-0002', 0),
  ]);
  assert.deepEqual([ra.status, rb.status].sort(), [201, 409]);
  const winner = ra.status === 201 ? a : b;
  const loser = ra.status === 409 ? ra : rb;
  assert.equal(loser.body.error, 'slot_taken');
  const board = await winner.get('/api/slots').then(response => response.json());
  const t3 = board.slots.find(slot => slot.id === T3);
  assert.equal(t3.claim.status, 'held');
  assert.equal(t3.claim.mine, true);
  const otherBoard = await (winner === a ? b : a).get('/api/slots').then(response => response.json());
  assert.equal(otherBoard.slots.find(slot => slot.id === T3).claim.mine, false);
});
