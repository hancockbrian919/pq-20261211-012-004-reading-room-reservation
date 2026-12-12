import {catalogPage} from '../collection/access.js';
import {modes, order, stops} from './course.js';
import {evidence, mark, record, remove} from '../portfolio/notes.js';
import {requireThat, own} from './requirements.js';

export function enrollment(mode) {
  own(modes, mode, '阅览席');
  return {
    mode,
    revision: 0,
    progress: Object.fromEntries(order.map(id => [id, {seen: {}, notes: {}, done: null}])),
    portfolio: null,
  };
}

export function activeStop(state) {
  return order.find(id => !state.progress[id].done) ?? null;
}

export function trailed(state) {
  const active = activeStop(state);
  return order.map(id => {
    const {id: key, title, theme, required} = stops[id];
    const step = state.progress[id];
    return {
      id: key, title, theme, required, evidence: evidence(step),
      done: Boolean(step.done), available: step.done !== null || id === active,
    };
  });
}

export function reading(state, id, authority = null) {
  const activity = own(stops, id, '研学点');
  const progress = state.progress[id];
  requireThat(progress.done || id === activeStop(state), 'needs_prerequisite', '请先完成前一站', 409);
  const grant = authority?.grant ?? null;
  const volumes = activity.sources.map(ref => {
    const source = catalogPage(ref.book, ref.version, grant);
    return {...source, leaves: source.leaves.filter(leaf => ref.pages.includes(leaf.number))};
  });
  const totals = evidence(progress);
  return {...activity, volumes, progress, totals,
    ready: !progress.done && totals.sources.length >= activity.required};
}

function complete(state, activity, _, at) {
  const step = state.progress[activity.id];
  const actual = evidence(step);
  requireThat(actual.sources.length >= activity.required, 'incomplete_evidence',
    '仍需要来自不同馆藏的引用', 409, {required: activity.required, sources: actual.sources.length});
  step.done = {at, total: actual.entries, sources: actual.sources};
  return {step: activity.id, unlocked: activeStop(state)};
}

const transitions = {mark, note: record, remove, complete};

const slotTransitions = {
  reserve: (authority, input, at) => authority.slots.reserve(authority.seatId, input, at),
  checkin: (authority, input, at) => authority.slots.checkIn(authority.seatId, input, at),
};

export function takeAction(state, operation, input, at, authority = null) {
  if (authority && Object.hasOwn(slotTransitions, operation)) {
    return slotTransitions[operation](authority, input, at);
  }
  const activity = own(stops, input.step, '研学点');
  requireThat(activity.id === activeStop(state), 'inactive_step', '当前只可办理正在研学的一站', 409);
  return own(transitions, operation, '研学操作')(state, activity, input, at, authority);
}
