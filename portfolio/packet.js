import {activeStop} from '../trail/progress.js';
import {order, modes, stops} from '../trail/course.js';
import {requireThat, text} from '../trail/requirements.js';
import {originLabel} from '../collection/slots.js';

export function build(state, input, at) {
  requireThat(!activeStop(state), 'course_incomplete', '请完成全部研学点再生成完成册', 409);
  requireThat(!state.portfolio, 'already_issued', '本次路线已有完成册', 409);
  const caption = text(input.caption, '完成册标题', 72);
  const sections = order.map(id => {
    const data = state.progress[id];
    return {id, title: stops[id].title, finishedAt: data.done.at, sources: data.done.sources,
      notes: Object.values(data.notes)};
  });
  state.portfolio = structuredClone({
    id: 'P-001', caption, mode: modes[state.mode], at, from: state.revision, sections,
  });
  return {portfolio: state.portfolio.id};
}

export function outline(value) {
  const {id, caption, from, at, mode} = value;
  return {id, caption, from, at, mode, stations: value.sections.map(section => ({
    id: section.id, title: section.title, sources: section.sources,
    notes: section.notes.length, finishedAt: section.finishedAt,
  }))};
}

export function section(value, id) {
  const found = value.sections.find(item => item.id === id);
  requireThat(found, 'missing', '完成册中没有这站', 404);
  return {packet: value.id, from: value.from, ...found};
}

export function downloadable(data) {
  const lines = [
    data.caption, data.id + ' · 工作版 ' + data.from, data.mode, '生成时间 ' + data.at,
  ];
  for (const unit of data.sections) {
    lines.push('', unit.title, '完成时间 ' + unit.finishedAt);
    for (const entry of unit.notes) {
      lines.push(entry.accession + ' · 第' + entry.version + '版 第' + entry.page +
        '页 第' + entry.paragraph + '段', entry.quote,
        '来源：' + originLabel(entry), '笔记 · ' + entry.explanation);
    }
  }
  return lines.join('\n') + '\n';
}
