import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {build} from '../portfolio/packet.js';
import {enrollment, takeAction} from '../trail/progress.js';
import {integer, requireThat} from '../trail/requirements.js';
import {SlotDesk} from './slot-desk.js';
import {buildSchedule} from '../collection/slots.js';

function stable(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stable);
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
}

export function sessions(path, clock = () => new Date(), options = {}) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS lessons(
      id TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(id,revision)
    );
    CREATE TABLE IF NOT EXISTS receipts(
      id TEXT NOT NULL, op TEXT NOT NULL, exact TEXT NOT NULL, output TEXT NOT NULL, PRIMARY KEY(id,op)
    );
  `);
  const plan = options.slots ?? buildSchedule(clock().getTime());
  const slots = new SlotDesk(db, plan);
  const add = db.prepare('INSERT INTO lessons VALUES (?,?,?)');
  const latest = db.prepare('SELECT payload FROM lessons WHERE id=? ORDER BY revision DESC LIMIT 1');
  const selected = db.prepare('SELECT payload FROM lessons WHERE id=? AND revision=?');
  const replay = db.prepare('SELECT exact,output FROM receipts WHERE id=? AND op=?');
  const save = db.prepare('INSERT INTO receipts VALUES (?,?,?,?)');

  function open(mode) {
    const state = enrollment(mode);
    const id = randomUUID();
    add.run(id, 0, JSON.stringify(state));
    return id;
  }

  function read(id, revision = null) {
    const row = revision === null ? latest.get(id) : selected.get(id, revision);
    requireThat(row, 'missing_state', '无法查到对应路线会话及版次', 404);
    return JSON.parse(row.payload);
  }

  function perform(id, action, op, raw) {
    requireThat(raw && typeof raw === 'object' && !Array.isArray(raw), 'invalid_payload', '操作需要对象', 400);
    requireThat(typeof op === 'string' && /^[\w-]{8,90}$/u.test(op), 'invalid_op', '操作号无效', 400);
    const {revision, ...input} = raw;
    integer(revision, '路线版次', 0, Number.MAX_SAFE_INTEGER);
    const exact = JSON.stringify(stable({action, revision, input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = replay.get(id, op);
      if (previous) {
        requireThat(previous.exact === exact, 'different_operation', '同一操作号内容不一致', 409);
        db.exec('COMMIT');
        return {...JSON.parse(previous.output), replayed: true};
      }
      const current = read(id);
      requireThat(current.revision === revision, 'stale_revision', '研学进度已更新，请复查当前路线', 409,
        {revision: current.revision});
      const at = clock().toISOString();
      const nowMs = Date.parse(at);
      const authority = {
        mode: current.mode,
        seatId: id,
        now: at,
        grant: slots.grantForSeat(id, nowMs),
        slots,
      };
      const result = action === 'issue' ? build(current, input, at)
        : takeAction(current, action, input, at, authority);
      const output = {revision: ++current.revision, at, ...result};
      add.run(id, current.revision, JSON.stringify(current));
      save.run(id, op, exact, JSON.stringify(output));
      db.exec('COMMIT');
      return {...output, replayed: false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {open, read, perform, close: () => db.close(), clock, slots, plan};
}
