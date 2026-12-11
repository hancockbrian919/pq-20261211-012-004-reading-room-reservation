import {button, element} from './dom.js';

export function overview(host, seat, state, handlers) {
  seat.textContent = state.modeName ?? '三站路线 · 合成研学材料';
  if (!state.mode) {
    host.replaceChildren(
      element('p', {}, '选择演示席，沿三站路线用馆藏原页完成研学笔记。'),
      element('div', {class: 'actions'}, ...state.options.map(entry =>
        button(entry.name, () => handlers.enrol(entry.id), {'data-seat': entry.id}))));
    return;
  }
  const stops = state.steps.map(step => {
    const description = step.done ? '已完成' : step.available
      ? '已引用 ' + step.evidence.sources.length + ' / ' + step.required + ' 种馆藏'
      : '前一站完成后开放';
    return element('li', {class: 'card'},
      element('p', {}, step.theme),
      element('h3', {}, step.title),
      element('p', {'data-progress': step.id}, description),
      element('div', {class: 'actions'}, button(step.done ? '查看' : '进入研学点',
        () => handlers.open(step.id), {disabled: !step.available, 'data-step': step.id})));
  });
  host.replaceChildren(element('ol', {class: 'stops'}, ...stops));
  const extras = element('div', {class: 'actions'},
    button('工作版回看', handlers.history, {class: 'secondary', 'data-history': true}));
  if (!state.active) {
    extras.prepend(button(state.issued ? '查看完成册' : '生成完成册', handlers.packet, {'data-packet': true}));
  }
  host.append(extras);
}
