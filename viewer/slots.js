import {button, element} from './dom.js';
import {query} from './client.js';
import {clockLabel} from '../collection/slots.js';

function rowStateCopy(slot) {
  const start = clockLabel(slot.startsAt);
  const end = clockLabel(slot.endsAt);
  const deadline = clockLabel(slot.checkInDeadlineAt);
  if (slot.state === 'held-mine') {
    return '你已取得本时段预约 · 请于 ' + clockLabel(slot.claim.deadlineAt)
      + ' 前到场核验（时段 ' + start + '–' + end + '）';
  }
  if (slot.state === 'verified-mine') {
    return '已完成到场核验 · 原件查阅与引文资格有效至 ' + clockLabel(slot.endsAt)
      + '（时段 ' + start + '–' + end + '）';
  }
  if (slot.state === 'held-other') {
    return '已有学员取得当前预约 · 待 ' + clockLabel(slot.claim.deadlineAt) + ' 前到场核验';
  }
  if (slot.state === 'verified-other') {
    return '原件正在该时段被已核验学员使用，请选择其他时段或等待后续时段';
  }
  if (slot.state === 'released') {
    return '上一预约逾期未核验已释放 · 现在可预约接手（' + start + '–' + end + '）';
  }
  if (slot.state === 'finished') return '时段 ' + start + '–' + end + ' 已结束';
  return '可预约 · 时段 ' + start + '–' + end + '，开始后 ' + deadline + ' 前须到场核验';
}

function accessCopy(access) {
  if (!access) return {state: 'none', granted: 'false', text: '你当前没有进行中的原件时段预约，可在下方预约一个时段。'};
  if (access.status === 'held') {
    return {
      state: 'held', granted: 'false',
      text: '当前预约资格：' + access.slotId + ' 已取得（待到场核验，截止 ' + clockLabel(access.deadlineAt)
        + '）。预约期间可先选读公开通信页。',
    };
  }
  if (access.granted) {
    return {
      state: 'verified', granted: 'true',
      text: '当前预约资格：' + access.slotId + ' 已完成到场核验，纸本原件页已开放查阅与引文（有效至 '
        + clockLabel(access.until) + '）。',
    };
  }
  return {state: 'closed', granted: 'false', text: '预约时段 ' + access.slotId + ' 已结束，可预约后续时段。'};
}

export async function mountSlotDesk(host, actions) {
  const accessBox = element('div', {class: 'slot-access', 'data-slot-access': '', 'data-state': 'loading',
    'data-granted': 'false', 'aria-live': 'polite'}, '正在读取当前预约资格…');
  const list = element('ul', {class: 'slot-list', 'data-slot-list': ''});
  const errorBox = element('p', {class: 'error', hidden: true});
  host.replaceChildren(
    element('section', {class: 'slot-desk', 'data-slot-desk': '', 'aria-labelledby': 'slot-desk-title'},
      element('h3', {id: 'slot-desk-title'}, '校园通信纸本原件 · 时段预约台'),
      element('p', {class: 'slot-policy'},
        'CB-033 纸本原件由保管席逐时段提供。先预约取得时段独占资格，预约期间可研学公开通信；'
        + '完成到场核验后才开放原件页查阅与引文。逾期未核验会释放时段，供后来的学员接手。'),
      accessBox,
      list,
      errorBox,
      element('div', {class: 'actions'},
        button('刷新时段', () => refresh(), {class: 'secondary', 'data-slots-refresh': true}))));

  let data = null;
  let controller = null;

  function render() {
    const copy = accessCopy(data?.access ?? null);
    accessBox.dataset.state = copy.state;
    accessBox.dataset.granted = copy.granted;
    accessBox.textContent = copy.text;
    list.replaceChildren(...(data?.slots ?? []).map(slot => {
      const row = element('li', {class: 'slot-row', 'data-slot-row': slot.id, 'data-slot-state': slot.state});
      const actionsRow = element('div', {class: 'actions'});
      if (slot.canReserve) {
        actionsRow.append(button('预约此时段', () => act('reserve', slot.id),
          {'data-reserve': slot.id}));
      } else if (slot.claim?.mine && slot.claim.status === 'held') {
        actionsRow.append(button('到场核验', () => act('checkin', slot.id),
          {'data-checkin': slot.id}));
      } else if (slot.claim?.mine && slot.claim.status === 'verified') {
        actionsRow.append(element('span', {class: 'slot-badge', 'data-slot-badge': 'verified-mine'}, '已核验'));
      } else if (slot.claim && !slot.claim.mine) {
        actionsRow.append(element('span', {class: 'slot-badge'},
          slot.claim.status === 'verified' ? '他人核验使用中' : '他人已预约'));
      }
      row.append(
        element('p', {class: 'slot-time'}, slot.id + ' · ' + clockLabel(slot.startsAt) + '–' + clockLabel(slot.endsAt)),
        element('p', {class: 'slot-status', 'data-slot-status': slot.id}, rowStateCopy(slot)),
        actionsRow);
      return row;
    }));
  }

  async function refresh() {
    if (actions.signal.aborted) return;
    errorBox.hidden = true;
    try {
      const next = await query('slots', {signal: actions.signal});
      if (actions.signal.aborted) return;
      data = next;
      render();
    } catch (error) {
      if (actions.signal.aborted || error.name === 'AbortError') return;
      errorBox.textContent = error.message || '时段状态读取失败';
      errorBox.hidden = false;
    }
  }

  async function act(operation, slotId) {
    const ok = await actions.submit(operation, {slotId});
    if (ok) await refresh();
  }

  await refresh();
  return {refresh, render: () => render()};
}
