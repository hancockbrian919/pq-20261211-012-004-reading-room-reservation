import {randomUUID} from 'node:crypto';
import {
  TAKEOVER_CHECKIN_MS,
  iso,
} from '../collection/slots.js';
import {Denied, requireThat} from '../trail/requirements.js';

const ACTIVE_STATUSES = ['held', 'verified'];

// 时段预约台：所有席位共享同一份时段占用，预约/核验在调用方的 SQLite
// 事务内执行（sessions.perform 已开启 BEGIN IMMEDIATE），查询快照自行
// 开启事务做惰性逾期释放。
export class SlotDesk {
  constructor(db, plan) {
    this.db = db;
    this.plan = new Map(plan.map(slot => [slot.id, slot]));
    db.exec(`
      CREATE TABLE IF NOT EXISTS reservations(
        id TEXT PRIMARY KEY,
        slot_id TEXT NOT NULL,
        seat_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        reserved_at TEXT NOT NULL,
        deadline_at TEXT NOT NULL,
        deadline_ms INTEGER NOT NULL,
        ends_ms INTEGER NOT NULL,
        checked_in_at TEXT,
        released_at TEXT,
        release_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_res_slot ON reservations(slot_id, status);
      CREATE INDEX IF NOT EXISTS idx_res_seat ON reservations(seat_id, status);
      CREATE UNIQUE INDEX IF NOT EXISTS ux_res_slot_active
        ON reservations(slot_id) WHERE status IN ('held','verified');
      CREATE UNIQUE INDEX IF NOT EXISTS ux_res_seat_active
        ON reservations(seat_id) WHERE status IN ('held','verified');
    `);
    this.insert = db.prepare(`
      INSERT INTO reservations(id, slot_id, seat_id, status, created_at, reserved_at,
        deadline_at, deadline_ms, ends_ms, checked_in_at, released_at, release_reason)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    this.getById = db.prepare('SELECT * FROM reservations WHERE id=?');
    this.activeForSlot = db.prepare(
      "SELECT * FROM reservations WHERE slot_id=? AND status IN ('held','verified') ORDER BY rowid DESC LIMIT 1");
    this.activeForSeat = db.prepare(
      "SELECT * FROM reservations WHERE seat_id=? AND status IN ('held','verified') ORDER BY rowid DESC LIMIT 1");
    this.latestForSlot = db.prepare(
      'SELECT * FROM reservations WHERE slot_id=? ORDER BY rowid DESC LIMIT 1');
    this.verifiedForSeat = db.prepare(
      "SELECT * FROM reservations WHERE seat_id=? AND status='verified' ORDER BY rowid DESC LIMIT 1");
    this.expireHeld = db.prepare(
      "UPDATE reservations SET status='expired', released_at=?, release_reason='overdue' "
      + 'WHERE status=\'held\' AND deadline_ms < ?');
    this.closeVerified = db.prepare(
      "UPDATE reservations SET status='closed', released_at=?, release_reason='ended' "
      + 'WHERE status=\'verified\' AND ends_ms < ?');
    this.markVerified = db.prepare(
      "UPDATE reservations SET status='verified', checked_in_at=? WHERE id=?");
  }

  sweep(nowMs) {
    const at = iso(nowMs);
    this.expireHeld.run(at, nowMs);
    this.closeVerified.run(at, nowMs);
  }

  // 当前席位可用于原件页查阅/引文的授权：必须是本人、已核验且仍在时段内。
  // 只读判断，不在此写释放状态；逾期 held 本来就不产生授权。
  grantForSeat(seatId, nowMs) {
    requireThat(typeof seatId === 'string', 'not_enrolled', '请先选择研学席', 401);
    const row = this.verifiedForSeat.get(seatId);
    if (!row || nowMs > row.ends_ms) return null;
    return {
      slotId: row.slot_id,
      reservationId: row.id,
      checkedInAt: row.checked_in_at,
      until: iso(row.ends_ms),
    };
  }

  #view(row, seatId, nowMs) {
    if (!row) return null;
    const slot = this.plan.get(row.slot_id);
    const mine = row.seat_id === seatId;
    const windowEnd = row.status === 'held' ? row.deadline_ms : row.ends_ms;
    return {
      reservationId: row.id,
      slotId: row.slot_id,
      mine,
      status: row.status,
      reservedAt: row.reserved_at,
      deadlineAt: row.deadline_at,
      checkedInAt: row.checked_in_at,
      releasedAt: row.released_at,
      releaseReason: row.release_reason,
      remainingMs: Math.max(0, windowEnd - nowMs),
      state: mine
        ? (row.status === 'verified' ? 'verified-mine' : 'held-mine')
        : (row.status === 'verified' ? 'verified-other' : 'held-other'),
      title: slot?.id ?? row.slot_id,
    };
  }

  #slotView(slot, seatId, nowMs) {
    const claimRow = this.activeForSlot.get(slot.id) ?? null;
    const claim = this.#view(claimRow, seatId, nowMs);
    const latestRow = this.latestForSlot.get(slot.id);
    const last = latestRow && latestRow.id !== claimRow?.id && ['expired', 'closed'].includes(latestRow.status)
      ? {status: latestRow.status, releasedAt: latestRow.released_at, reason: latestRow.release_reason}
      : null;
    const phase = nowMs < slot.startsMs ? 'upcoming' : nowMs < slot.endsMs ? 'open' : 'finished';
    return {
      id: slot.id,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      checkInDeadlineAt: slot.checkInDeadlineAt,
      phase,
      claim,
      lastRelease: last,
      state: claim ? claim.state : (last ? 'released' : phase),
      canReserve: !claim && nowMs < slot.endsMs,
      canCheckIn: Boolean(claim && claim.mine && claim.status === 'held' && nowMs <= claimRow.deadline_ms),
    };
  }

  // GET /api/slots：惰性释放后返回全员可见的时段占用与本席资格。
  snapshot(seatId, nowMs) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.sweep(nowMs);
      const slots = [...this.plan.values()].map(slot => this.#slotView(slot, seatId, nowMs));
      const mineRow = this.activeForSeat.get(seatId) ?? null;
      const access = mineRow ? {
        slotId: mineRow.slot_id,
        reservationId: mineRow.id,
        status: mineRow.status,
        reservedAt: mineRow.reserved_at,
        deadlineAt: mineRow.deadline_at,
        checkedInAt: mineRow.checked_in_at,
        until: iso(mineRow.ends_ms),
        granted: mineRow.status === 'verified' && nowMs <= mineRow.ends_ms,
      } : null;
      this.db.exec('COMMIT');
      return {
        ref: {book: 'campus', version: 1, page: 3, accession: 'CB-033', title: '原件查阅', name: '港城校园生活通信'},
        now: iso(nowMs),
        policy: {slotLengthMinutes: 30, arrivalGraceMinutes: 8, takeoverCheckinMinutes: 2},
        slots,
        access,
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  #slotId(input) {
    const slotId = input?.slotId;
    requireThat(typeof slotId === 'string' && /^[A-Za-z0-9-]{1,40}$/u.test(slotId),
      'bad_data', '请选择有效的原件时段', 400);
    const slot = this.plan.get(slotId);
    requireThat(slot, 'missing', '找不到该原件时段', 404);
    return {slotId, slot};
  }

  // POST /api/act/reserve —— 同一时段只有一个活跃预约（部分唯一索引兜底）。
  reserve(seatId, input, at) {
    const {slotId, slot} = this.#slotId(input);
    const nowMs = Date.parse(at);
    this.sweep(nowMs);
    const mine = this.activeForSeat.get(seatId);
    requireThat(!mine, 'already_reserved',
      '你已有进行中的时段预约，请先完成到场核验或等待其逾期释放', 409, {slotId: mine?.slot_id ?? null});
    const taken = this.activeForSlot.get(slotId);
    requireThat(!taken, 'slot_taken',
      '该时段已有学员取得当前预约，可选择其他时段，或等待逾期释放后接手', 409,
      {slotId, holderStatus: taken?.status ?? null});
    requireThat(nowMs < slot.endsMs, 'slot_finished', '该时段已经结束，无法预约', 409, {slotId});
    // 准点预约使用时段固定核验截止；逾期释放后的接手预约给一个短核验宽限。
    const deadlineMs = nowMs <= slot.deadlineMs ? slot.deadlineMs : nowMs + TAKEOVER_CHECKIN_MS;
    const id = randomUUID();
    this.insert.run(id, slotId, seatId, 'held', at, at, iso(deadlineMs), deadlineMs, slot.endsMs,
      null, null, null);
    const row = this.getById.get(id);
    return {slotId, status: 'held', reservation: this.#view(row, seatId, nowMs)};
  }

  // POST /api/act/checkin —— 到场核验；重复确认幂等，逾期迟到一律拒绝。
  checkIn(seatId, input, at) {
    const {slotId} = this.#slotId(input);
    const nowMs = Date.parse(at);
    this.sweep(nowMs);
    const row = this.db.prepare(
      'SELECT * FROM reservations WHERE seat_id=? AND slot_id=? ORDER BY rowid DESC LIMIT 1')
      .get(seatId, slotId);
    requireThat(row, 'no_reservation', '没有该时段的预约记录，请先预约', 409, {slotId});
    if (row.status === 'verified') {
      return {slotId, status: 'verified', repeated: true,
        reservation: this.#view(row, seatId, nowMs), checkedInAt: row.checked_in_at};
    }
    if (row.status === 'expired' || row.status === 'closed') {
      throw new Denied('slot_expired',
        '预约已逾期释放，逾期后的迟到确认不能取得原件资格，请重新预约时段', 409,
        {slotId, status: row.status, releasedAt: row.released_at});
    }
    if (nowMs > row.deadline_ms) {
      this.expireHeld.run(at, nowMs);
      throw new Denied('slot_expired',
        '预约已超过到场核验截止时间并释放，迟到确认无效，请重新预约时段', 409,
        {slotId, releasedAt: at});
    }
    this.markVerified.run(at, row.id);
    const updated = this.getById.get(row.id);
    return {slotId, status: 'verified', repeated: false,
      reservation: this.#view(updated, seatId, nowMs), checkedInAt: at};
  }

  close() {
    // 数据库句柄由 sessions 统一关闭。
  }
}
