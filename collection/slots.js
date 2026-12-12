// 校园通信（CB-033）纸本原件的时段表。
// 纸本原件只在保管席排定的时段内逐时段提供；预约是时段的独占申领，
// 到场核验后才产生该席的原件查阅/引文资格。

export const ORIGINAL_REF = Object.freeze({book: 'campus', version: 1, page: 3});
export const ORIGINAL_ACCESSION = 'CB-033';
export const ORIGINAL_TITLE = '原件查阅';
export const ORIGINAL_NAME = '港城校园生活通信';

export const SLOT_LENGTH_MS = 30 * 60_000; // 每个时段 30 分钟
export const ARRIVAL_GRACE_MS = 8 * 60_000; // 时段开始后 8 分钟内须到场核验
export const TAKEOVER_CHECKIN_MS = 2 * 60_000; // 逾期释放后接手者的核验宽限

// 与测试工作台 fixedClock 的起点一致：2026-12-11 12:00 UTC。
export const ACTIVITY_ANCHOR_MS = Date.UTC(2026, 11, 11, 12, 0, 0);
export const SLOT_COUNT = 4;

export function isOriginalRef(book, version, page) {
  return book === ORIGINAL_REF.book && Number(version) === ORIGINAL_REF.version
    && Number(page) === ORIGINAL_REF.page;
}

export function iso(ms) {
  return new Date(Number(ms)).toISOString();
}

// 以 anchor 为第一个时段起点，顺序生成整日（演示用）时段表。
export function buildSchedule(anchorMs = ACTIVITY_ANCHOR_MS, count = SLOT_COUNT) {
  const anchor = Number(anchorMs);
  return Array.from({length: count}, (_, index) => {
    const startsMs = anchor + index * SLOT_LENGTH_MS;
    const endsMs = startsMs + SLOT_LENGTH_MS;
    const deadlineMs = startsMs + ARRIVAL_GRACE_MS;
    return Object.freeze({
      id: `CB-033-T${index + 1}`,
      ref: {...ORIGINAL_REF},
      startsAt: iso(startsMs),
      endsAt: iso(endsMs),
      checkInDeadlineAt: iso(deadlineMs),
      startsMs,
      endsMs,
      deadlineMs,
    });
  });
}

// 把 ISO 时间格式化为 UTC 的 HH:MM，供移动端稳定显示。
export function clockLabel(value) {
  if (!value) return '--:--';
  return String(value).slice(11, 16);
}

// 引文/完成册中的证据来源标注：公开材料 vs 当时许可的纸本原件。
export function originLabel(note) {
  if (note?.source === 'paper_original') {
    const slot = note.origin?.slotId ?? '未知时段';
    const checked = note.origin?.checkedInAt
      ? String(note.origin.checkedInAt).slice(0, 16).replace('T', ' ')
      : '';
    return '纸本原件 · 时段 ' + slot
      + (checked ? ' · 到场核验 ' + checked + '（当时许可）' : '（当时许可）');
  }
  return '公开材料';
}
