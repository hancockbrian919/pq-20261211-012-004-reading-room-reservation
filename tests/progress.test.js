import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {sessions} from '../local/sessions.js';
import {reading, trailed} from '../trail/progress.js';
import {downloadable, outline, section} from '../portfolio/packet.js';
import {opening, campus, alumni, comparison, completeOpening, direct, directory, fixedClock} from './workbench.js';

function fixture(t, mode) {
  const store = sessions(':memory:', fixedClock());
  t.after(() => store.close());
  return {store, lesson: direct(store, mode)};
}

test('the opening source anchors the exact edition and paragraph before unlocking comparison', t => {
  const {lesson} = fixture(t);
  const before = trailed(lesson.read());
  assert.deepEqual(before.map(item => [item.id, item.available]), [
    ['opening', true], ['campus', false], ['alumni', false],
  ]);
  assert.throws(() => reading(lesson.read(), 'campus'), {code: 'needs_prerequisite'});
  assert.throws(() => lesson.act('note', {...opening, paragraph: 1, explanation: '未登记'}),
    {code: 'unread_page'});
  assert.throws(() => lesson.act('mark', {...opening, version: 2}), {code: 'foreign_source'});
  assert.equal(lesson.read().revision, 0);
  lesson.act('mark', opening);
  assert.throws(() => lesson.act('note', {...opening, paragraph: 0, explanation: '找不到引文'}),
    {code: 'invalid_number'});
  assert.throws(() => lesson.act('note', {...opening, paragraph: 3, explanation: '没有第三段'}),
    {code: 'invalid_number'});
  lesson.act('note', {...opening, paragraph: 2, explanation: '先登记再核对'});
  const route = reading(lesson.read(), 'opening');
  const entry = Object.values(route.progress.notes)[0];
  assert.equal(entry.quote, '首日书架只开放两排，值班人员开始抄登记簿。');
  assert.equal(entry.version, 1);
  assert.equal(entry.accession, 'TC-018');
  assert.equal(entry.citation, 'docks/1/1/2');
  assert.deepEqual(route.totals, {entries: 1, sources: ['docks'], pages: ['docks/1/1']});
  assert.equal(route.ready, true);
  assert.equal(lesson.act('complete', {step: opening.step}).unlocked, 'campus');
  const after = trailed(lesson.read());
  assert.deepEqual(after.map(item => [item.id, item.available, item.done]), [
    ['opening', true, true], ['campus', true, false], ['alumni', false, false],
  ]);
  assert.equal(lesson.read(0).progress.opening.done, null);
  assert.equal(lesson.read(1).progress.opening.notes[entry.citation], undefined);
});

test('page marks survive note edits and removals without counting one collection twice', t => {
  const {lesson} = fixture(t);
  completeOpening(lesson);
  lesson.cite(campus, '投稿按送交先后登记。');
  lesson.act('note', {...campus, paragraph: 2, explanation: '序号按已有送稿顺序。'});
  lesson.cite({...campus, page: 2}, '图书互助在午后举行。');
  let station = reading(lesson.read(), 'campus');
  assert.equal(station.totals.entries, 3);
  assert.equal(station.totals.pages.length, 2);
  assert.equal(station.totals.sources.length, 1);
  assert.equal(station.ready, false);
  const revision = lesson.read().revision;
  assert.throws(() => lesson.act('complete', {step: 'campus'}), error =>
    error.code === 'incomplete_evidence' && error.details.required === 2 && error.details.sources === 1);
  assert.equal(lesson.read().revision, revision);
  lesson.cite(comparison, '公共阅览改了开放时段。');
  assert.equal(reading(lesson.read(), 'campus').ready, true);
  lesson.act('remove', {step: 'campus', citation: 'docks/1/2/1'});
  station = reading(lesson.read(), 'campus');
  assert.equal(station.ready, false);
  assert.ok(station.progress.seen['docks/1/2']);
  lesson.act('note', {...comparison, paragraph: 2, explanation: '讨论桌及归还材料的要求。'});
  assert.equal(lesson.act('complete', {step: 'campus'}).unlocked, 'alumni');
  assert.deepEqual(lesson.read().progress.campus.done.sources, ['campus', 'docks']);
  assert.throws(() => lesson.act('remove', {step: 'campus', citation: 'docks/1/2/2'}), {code: 'inactive_step'});
});

test('signing fixes notes and sources, while prior snapshots keep unsigned state', t => {
  const {lesson} = fixture(t, 'onsite');
  assert.throws(() => lesson.act('issue', {caption: '未完成'}), {code: 'course_incomplete'});
  completeOpening(lesson);
  lesson.cite({...campus, page: 3}, '原件由保管席当面提供。');
  lesson.cite(comparison, '晚间阅览有固定时段。');
  lesson.act('complete', {step: 'campus'});
  lesson.cite(alumni, '整理旧稿时保留未完成推论。', 2);
  assert.equal(lesson.act('complete', {step: 'alumni'}).unlocked, null);
  const before = lesson.read().revision;
  assert.throws(() => lesson.act('issue', {caption: '  '}), {code: 'invalid_text'});
  const issued = lesson.act('issue', {caption: ' 到馆研学完成册 '});
  assert.equal(issued.revision, before + 1);
  assert.equal(issued.portfolio, 'P-001');
  assert.equal(lesson.read(before).portfolio, null);
  const booklet = lesson.read().portfolio;
  assert.deepEqual(outline(booklet).stations.map(station => [station.id, station.notes]), [
    ['opening', 1], ['campus', 2], ['alumni', 1],
  ]);
  assert.deepEqual(section(booklet, 'campus').sources, ['campus', 'docks']);
  assert.equal(section(booklet, 'alumni').notes[0].paragraph, 2);
  assert.throws(() => section(booklet, 'unknown'), {code: 'missing'});
  assert.equal(outline(booklet).from, before);
  assert.equal(outline(booklet).mode, '到馆演示席');
  assert.match(downloadable(booklet), /^到馆研学完成册\nP-001/u);
  assert.match(downloadable(booklet), /CB-033 · 第1版 第3页 第1段\n讨论记录由保管席当面提供。/u);
  assert.throws(() => lesson.act('issue', {caption: '换标题'}), {code: 'already_issued'});
  assert.equal(lesson.read().portfolio.caption, '到馆研学完成册');
});

test('a reopened database retains the original receipt even after another revision', async t => {
  const path = join(await directory(t), 'reuse.sqlite');
  const first = sessions(path, fixedClock());
  const firstCopy = direct(first);
  const initial = {...opening, revision: 0};
  let original;
  try {
    original = first.perform(firstCopy.id, 'mark', 'original-mark', initial);
    firstCopy.act('note', {...opening, paragraph: 1, explanation: '原来第一版的笔记'});
    assert.equal(firstCopy.read().revision, 2);
  } finally {
    first.close();
  }
  const reopened = sessions(path, fixedClock());
  t.after(() => reopened.close());
  const recovered = reopened.perform(firstCopy.id, 'mark', 'original-mark',
    {page: 1, revision: 0, step: 'opening', version: 1, book: 'docks'});
  assert.deepEqual(recovered, {...original, replayed: true});
  assert.equal(reopened.read(firstCopy.id).revision, 2);
  assert.throws(() => reopened.perform(firstCopy.id, 'mark', 'original-mark', {...initial, page: 2}),
    {code: 'different_operation'});
  assert.throws(() => reopened.perform(firstCopy.id, 'mark', 'different-mark', {...initial, page: 2}),
    error => error.code === 'stale_revision' && error.details.revision === 2);
  const current = reopened.perform(firstCopy.id, 'mark', 'different-mark', {...initial, page: 2, revision: 2});
  assert.equal(current.revision, 3);
  assert.equal(reopened.read(firstCopy.id, 2).progress.opening.seen['docks/1/2'], undefined);
});

test('operation keys and review progress are isolated by seat', t => {
  const {store, lesson: remote} = fixture(t);
  const onsite = direct(store, 'onsite');
  const refs = [{...opening, revision: 0}, {...opening, page: 2, revision: 0}];
  const remoteMark = store.perform(remote.id, 'mark', 'shared-request', refs[0]);
  const onsiteMark = store.perform(onsite.id, 'mark', 'shared-request', refs[1]);
  assert.equal(remoteMark.page, 'docks/1/1');
  assert.equal(onsiteMark.page, 'docks/1/2');
  assert.equal(remote.read().progress.opening.seen[onsiteMark.page], undefined);
  assert.equal(onsite.read().progress.opening.seen[remoteMark.page], undefined);
  remote.act('note', {...opening, paragraph: 1, explanation: '只记校外席的理解'});
  remote.act('complete', {step: 'opening'});
  assert.equal(onsite.read().revision, 1);
  assert.throws(() => reading(onsite.read(), 'campus'), {code: 'needs_prerequisite'});
  for (const [desk, permissions] of [[remote, false], [onsite, true]]) {
    if (desk === onsite) completeOpening(onsite);
    const descriptions = reading(desk.read(), 'campus').volumes[0].leaves;
    assert.equal(descriptions.find(leaf => leaf.number === 3).available, permissions);
    if (permissions) desk.act('mark', {...campus, page: 3});
    else assert.throws(() => desk.act('mark', {...campus, page: 3}), {code: 'not_available'});
  }
});

test('a rejected operation leaves no receipt or partial read, note, or completion state', t => {
  const {store, lesson} = fixture(t);
  const key = 'correct-after-rejection';
  assert.throws(() => store.perform(lesson.id, 'note', key, {
    ...opening, revision: 0, paragraph: 1, explanation: '未读笔记',
  }), {code: 'unread_page'});
  assert.deepEqual(lesson.read().progress.opening, {done: null, notes: {}, seen: {}});
  const marked = store.perform(lesson.id, 'mark', key, {...opening, revision: 0});
  assert.equal(marked.replayed, false);
  assert.equal(marked.revision, 1);
  assert.throws(() => lesson.act('note', {...opening, paragraph: 1, explanation: '多行\n内容'}), {code: 'invalid_text'});
  const first = lesson.act('note', {...opening, paragraph: 1, explanation: '  原页里的短笔记  '});
  assert.equal(lesson.read().progress.opening.notes[first.citation].explanation, '原页里的短笔记');
  assert.throws(() => lesson.act('note', {...opening, paragraph: 1, explanation: '原页里的短笔记'}), {code: 'unchanged'});
  assert.equal(lesson.read().revision, 2);
});
