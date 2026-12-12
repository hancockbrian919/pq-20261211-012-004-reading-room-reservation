import {button, citation, element, originLine} from './dom.js';
import {query} from './client.js';

const labels = {same: '', removed: '当前版已移除', edited: '当前版已编辑'};

function stationNotes(data) {
  if (!data.opened) return element('p', {}, '这一版尚未开放该站。');
  if (!data.notes.length) return element('p', {}, '这一版没有引文。');
  return element('ul', {class: 'notes'}, ...data.notes.map(note =>
    element('li', {'data-note-source': note.source ?? 'public'},
      element('p', {class: 'citation'}, citation(note)),
      element('blockquote', {}, note.quote),
      originLine(note),
      element('p', {}, note.explanation),
      element('p', {class: 'citation'}, labels[note.change]))));
}

function stepButton(step, show) {
  const summary = step.read + ' 页已读 · ' + step.cited + ' 条引文 · ' + step.sources +
    ' / ' + step.required + ' 种馆藏';
  return element('li', {},
    button(step.title, () => show(step.id), {class: 'secondary', 'data-history-step': step.id}),
    element('p', {}, summary),
    element('p', {class: 'citation'}, step.changed ? step.changed + ' 条笔记有变动' : ''));
}

export async function history(host, revision, signal) {
  const listing = element('div', {'aria-live': 'polite'});
  const detail = element('div', {'aria-live': 'polite'});
  const input = element('input', {name: 'history-version', type: 'number', min: 0, max: revision, required: true});
  input.value = revision;
  const form = element('form', {},
    element('label', {}, '工作版次', input),
    element('div', {class: 'actions'}, element('button', {type: 'submit'}, '查阅工作版')));
  const pick = element('div');
  host.replaceChildren(element('div', {class: 'packet'},
    element('h2', {}, '工作版回看'), element('p', {}, '回看原先已经保存的引文与路线进展。'),
    form, pick, listing, detail));

  let selection = 0;
  let detailSize = 0;

  function url(version, station) {
    return 'history' + (station ? '/' + station : '') + '?revision=' + version;
  }

  async function open(version) {
    const current = ++selection;
    detailSize++;
    detail.replaceChildren();
    listing.textContent = '正在读取工作版…';
    try {
      const data = await query(url(version), {signal});
      if (current !== selection || signal.aborted) return;
      input.value = data.revision;
      input.max = data.latest;
      pick.replaceChildren(element('div', {class: 'actions'},
        button('前一版', () => open(data.revision - 1), {disabled: data.revision === 0, class: 'secondary'}),
        button('后一版', () => open(data.revision + 1), {disabled: data.revision === data.latest, class: 'secondary'})));
      listing.replaceChildren(
        element('h3', {'data-history-revision': data.revision}, '第 ' + data.revision + ' 版'),
        element('p', {}, data.issued ? '有已签发完成册' : '尚未签发完成册'),
        element('ul', {class: 'notes'}, ...data.stations.map(step =>
          stepButton(step, id => show(data.revision, id)))));
    } catch (error) {
      if (current === selection && !signal.aborted) listing.textContent = error.message;
    }
  }

  async function show(version, id) {
    const number = ++detailSize;
    detail.textContent = '正在读取本站旧版引文…';
    try {
      const data = await query(url(version, id), {signal});
      if (number === detailSize && !signal.aborted) {
        detail.replaceChildren(element('h3', {}, data.title), stationNotes(data));
      }
    } catch (error) {
      if (number === detailSize && !signal.aborted) detail.textContent = error.message;
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    open(Number(input.value));
  });
  await open(revision);
}
