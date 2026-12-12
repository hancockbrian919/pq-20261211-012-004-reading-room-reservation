import {originLabel} from '../collection/slots.js';

export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined || value === false) continue;
    node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children);
  return node;
}

export function button(label, handler, attributes = {}) {
  const control = element('button', {type: 'button', ...attributes}, label);
  control.addEventListener('click', handler);
  return control;
}

export function notice(host, message, error = false) {
  host.dataset.kind = error ? 'error' : 'info';
  host.textContent = message;
}

export function citation(note) {
  return note.accession + ' · 第' + note.version + '版 · ' + note.page + '页 ' + note.paragraph + '段';
}

export function originLine(note) {
  const source = note.source ?? 'public';
  return element('p', {class: 'origin', 'data-origin': source},
    '证据来源：' + originLabel(note));
}

export function renderedNotes(notes, actions) {
  const list = element('ul', {class: 'notes'});
  for (const note of notes) {
    const item = element('li', {
      'data-note-source': note.source ?? 'public',
    },
      element('p', {class: 'citation'}, citation(note)),
      element('blockquote', {}, note.quote),
      originLine(note),
      element('p', {}, note.explanation));
    if (actions) item.append(actions(note));
    list.append(item);
  }
  return list;
}
