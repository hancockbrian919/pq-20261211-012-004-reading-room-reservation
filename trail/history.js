import {order, stops} from './course.js';
import {evidence} from '../portfolio/notes.js';
import {activeStop} from './progress.js';
import {requireThat} from './requirements.js';

export function historicalSummary(state, latest) {
  requireThat(state.revision <= latest.revision && state.mode === latest.mode,
    'missing_state', '无法对照研学版次', 404);
  return {
    revision: state.revision,
    latest: latest.revision,
    mode: state.mode,
    active: activeStop(state),
    issued: state.portfolio !== null,
    stations: order.map(id => {
      const station = state.progress[id];
      const current = latest.progress[id];
      const totals = evidence(station);
      const changed = Object.values(station.notes).filter(note =>
        current.notes[note.citation]?.explanation !== note.explanation);
      return {
        id, title: stops[id].title, read: Object.keys(station.seen).length,
        cited: totals.entries, sources: totals.sources.length, required: stops[id].required,
        done: Boolean(station.done), changed: changed.length,
      };
    }),
  };
}

export function historicalStation(state, latest, id) {
  requireThat(Object.hasOwn(stops, id), 'missing', '找不到研学点', 404);
  const station = state.progress[id];
  const current = latest.progress[id];
  const notes = Object.values(station.notes).map(note => {
    const now = current.notes[note.citation];
    return {...note, change: !now ? 'removed' : now.explanation === note.explanation ? 'same' : 'edited'};
  });
  return {
    revision: state.revision, latest: latest.revision, id, title: stops[id].title,
    opened: Boolean(station.done) || activeStop(state) === id,
    notes,
  };
}
