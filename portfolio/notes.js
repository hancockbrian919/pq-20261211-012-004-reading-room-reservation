import {readingPage} from '../collection/access.js';
import {isOriginalRef} from '../collection/slots.js';
import {belongs} from '../trail/course.js';
import {Denied, requireThat, text, integer} from '../trail/requirements.js';

export function place(ref) {
  return ref.book + '/' + ref.version + '/' + ref.page;
}

// 每条引文的证据归属：公开材料，或当时凭已核验时段许可查阅的纸本原件。
export function originOf(ref, authority) {
  const grant = authority?.grant ?? null;
  if (isOriginalRef(ref.book, ref.version, ref.page)) {
    return {
      source: 'paper_original',
      origin: {
        kind: 'paper_original',
        slotId: grant.slotId,
        reservationId: grant.reservationId,
        checkedInAt: grant.checkedInAt,
        permittedUntil: grant.until,
      },
    };
  }
  return {source: 'public', origin: {kind: 'public_material'}};
}

function target(activity, input, authority) {
  const {book} = input;
  const version = integer(input.version, '版本', 1, 20);
  const page = integer(input.page, '页码', 1, 500);
  const ref = {book, version, page};
  requireThat(belongs(activity, ref), 'foreign_source', '该页不属于当前研学点', 409);
  const grant = authority?.grant ?? null;
  const found = readingPage(book, version, page, grant);
  if (isOriginalRef(book, version, page) && !found) {
    throw new Denied('not_available',
      '校园通信纸本原件需先预约时段并完成到场核验', 403);
  }
  requireThat(found, 'not_available', '此阅览席不能阅读该页', 403);
  return {ref, found, ...originOf(ref, authority)};
}

export function mark(state, activity, input, time, authority) {
  const {ref, found, source, origin} = target(activity, input, authority);
  const current = state.progress[activity.id];
  const key = place(ref);
  requireThat(!current.seen[key], 'already_read', '该页已登记阅读', 409);
  current.seen[key] = {...ref, accession: found.accession, at: time, source, origin};
  return {step: activity.id, page: key};
}

export function record(state, activity, input, time, authority) {
  const {ref, found, source, origin} = target(activity, input, authority);
  const current = state.progress[activity.id];
  const key = place(ref);
  requireThat(current.seen[key], 'unread_page', '请先完成这页的阅读登记', 409);
  const paragraph = integer(input.paragraph, '段落', 1, found.paragraphs.length);
  const explanation = text(input.explanation, '研学笔记', 180);
  const citation = key + '/' + paragraph;
  const previous = current.notes[citation];
  requireThat(previous?.explanation !== explanation, 'unchanged', '笔记内容未变化', 409);
  current.notes[citation] = {
    ...ref, paragraph, citation, quote: found.paragraphs[paragraph - 1],
    accession: found.accession, title: found.title, explanation, updated: time,
    source, origin,
  };
  return {step: activity.id, citation};
}

export function remove(state, activity, input) {
  const {notes} = state.progress[activity.id];
  requireThat(typeof input.citation === 'string' && Object.hasOwn(notes, input.citation),
    'missing', '没有这条笔记', 404);
  delete notes[input.citation];
  return {step: activity.id, citation: input.citation};
}

export function evidence(current) {
  const cited = Object.values(current.notes);
  return {
    entries: cited.length,
    sources: [...new Set(cited.map(item => item.book))],
    pages: [...new Set(cited.map(place))],
  };
}
