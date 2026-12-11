import {readingPage} from '../collection/access.js';
import {belongs} from '../trail/course.js';
import {requireThat, text, integer} from '../trail/requirements.js';

export function place(ref) {
  return ref.book + '/' + ref.version + '/' + ref.page;
}

function target(activity, input, mode) {
  const {book} = input;
  const version = integer(input.version, '版本', 1, 20);
  const page = integer(input.page, '页码', 1, 500);
  const ref = {book, version, page};
  requireThat(belongs(activity, ref), 'foreign_source', '该页不属于当前研学点', 409);
  const found = readingPage(book, version, page, mode);
  requireThat(found, 'not_available', '此阅览席不能阅读该页', 403);
  return {ref, found};
}

export function mark(state, activity, input, time) {
  const {ref, found} = target(activity, input, state.mode);
  const current = state.progress[activity.id];
  const key = place(ref);
  requireThat(!current.seen[key], 'already_read', '该页已登记阅读', 409);
  current.seen[key] = {...ref, accession: found.accession, at: time};
  return {step: activity.id, page: key};
}

export function record(state, activity, input, time) {
  const {ref, found} = target(activity, input, state.mode);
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
