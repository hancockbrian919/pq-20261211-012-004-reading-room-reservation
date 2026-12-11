import {button, notice} from './dom.js';
import {post, query, commandSender} from './client.js';
import {overview} from './overview.js';

const byId = id => document.getElementById(id);
const route = byId('route');
const seat = byId('seat');
const workspace = byId('workspace');
const packet = byId('portfolio');
const announcement = byId('announcement');

let state = null;
let active = null;
let busy = false;
const commands = commandSender(() => state.revision, result => {
  state.revision = Math.max(state.revision, result.revision);
});

function guard(operation, signal) {
  return Promise.resolve().then(operation).catch(error => {
    if (!signal?.aborted) notice(announcement, error.message, true);
  });
}

async function refresh() {
  state = await query('trail');
  overview(route, seat, state, handlers);
}

function view(kind, id, host) {
  active?.controller.abort();
  const controller = new AbortController();
  active = {kind, id, controller, update: null};
  workspace.hidden = workspace !== host;
  packet.hidden = packet !== host;
  host.textContent = '正在打开…';
  return active;
}

async function openStep(id) {
  const selected = view('reader', id, workspace);
  const signal = selected.controller.signal;
  await guard(async () => {
    const [data, module] = await Promise.all([query('step/' + id, {signal}), import('./reader.js')]);
    if (!signal.aborted) selected.update = module.reader(workspace, data, {signal, submit, guard});
  }, signal);
}

async function openPacket() {
  const selected = view('packet', null, packet);
  const signal = selected.controller.signal;
  await guard(async () => {
    const module = await import('./packet-view.js');
    if (!signal.aborted) await module.portfolio(packet, state, {signal, submit});
  }, signal);
}

async function openHistory() {
  const selected = view('history', null, workspace);
  const signal = selected.controller.signal;
  await guard(async () => {
    const module = await import('./history.js');
    if (!signal.aborted) await module.history(workspace, state.revision, signal);
  }, signal);
}

async function reconcile() {
  await refresh();
  const selected = active;
  if (selected?.kind === 'reader' && selected.update) {
    const signal = selected.controller.signal;
    const data = await query('step/' + selected.id, {signal});
    if (!signal.aborted) selected.update(data);
  }
}

async function settle(action) {
  if (busy) return false;
  busy = true;
  notice(announcement, '正在办理…');
  try {
    const result = await action();
    try {
      await reconcile();
      if (active?.kind === 'packet' && state.issued) await openPacket();
      notice(announcement, result?.replayed ? '已确认原办理结果。' : '办理完成。');
    } catch (error) {
      if (error.name !== 'AbortError') {
        notice(announcement, '已确认办理，请刷新查看更新后的进度。', true);
        announcement.append(' ', button('刷新进度', () => guard(reconcile), {class: 'secondary'}));
      }
    }
    return true;
  } catch (error) {
    if (commands.blocked()) {
      notice(announcement, '暂未收到办理结果。重新确认会沿用同一个操作号。', true);
      announcement.append(' ', button('重新确认', () => settle(() => commands.retry()), {class: 'secondary'}));
    } else {
      if (error.code === 'stale_revision') {
        // The form remains open with the reader's current draft.
        await guard(reconcile);
      }
      notice(announcement, error.message, true);
    }
    return false;
  } finally {
    busy = false;
  }
}

function submit(operation, input) {
  if (commands.blocked()) return false;
  return settle(() => commands.send(operation, input));
}

const handlers = {
  open: openStep,
  packet: openPacket,
  history: openHistory,
  enrol: mode => guard(async () => {
    if (busy) return;
    busy = true;
    try {
      await query('enrol', post({mode}));
      await refresh();
      notice(announcement, '研学席已就绪。');
    } finally {
      busy = false;
    }
  }),
};

guard(refresh);
