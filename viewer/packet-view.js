import {button, element, renderedNotes} from './dom.js';
import {query} from './client.js';

function application(host, actions) {
  const caption = element('input', {name: 'caption', maxlength: 72, required: true});
  const submit = element('button', {type: 'submit'}, '签发完成册');
  const form = element('form', {class: 'packet'},
    element('h2', {}, '生成完成册'),
    element('p', {}, '完成册保留签发时各站的馆藏引文和笔记。'),
    element('label', {}, '完成册标题', caption),
    element('div', {class: 'actions'}, submit));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await actions.submit('issue', {caption: caption.value});
    } finally {
      submit.disabled = false;
    }
  });
  host.replaceChildren(form);
  caption.focus();
}

async function outline(host, actions) {
  const data = await query('portfolio', {signal: actions.signal});
  if (actions.signal.aborted) return;
  const selected = element('div', {'aria-live': 'polite'});
  let serial = 0;
  async function showStation(station) {
    const request = ++serial;
    selected.textContent = '正在读取本节…';
    try {
      const unit = await query('portfolio/' + station.id, {signal: actions.signal});
      if (serial === request && !actions.signal.aborted) {
        selected.replaceChildren(element('h3', {}, unit.title), renderedNotes(unit.notes));
      }
    } catch (error) {
      if (serial === request && !actions.signal.aborted) selected.textContent = error.message;
    }
  }
  host.replaceChildren(element('div', {class: 'packet'},
    element('h2', {'data-caption': true}, data.caption),
    element('p', {}, data.mode + ' · 工作版 ' + data.from),
    element('div', {class: 'actions'}, ...data.stations.map(station =>
      button(station.title, () => showStation(station), {class: 'secondary', 'data-section': station.id}))),
    selected,
    element('div', {class: 'actions'}, element('a', {class: 'download', href: '/api/portfolio.txt'}, '下载完成册'))));
}

export async function portfolio(host, state, actions) {
  if (state.issued) await outline(host, actions);
  else application(host, actions);
}
