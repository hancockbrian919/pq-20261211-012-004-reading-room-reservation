import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sessions} from '../local/sessions.js';
import {server} from '../local/server.js';
import {manualClock} from '../local/clock.js';

export {manualClock};

export function fixedClock() {
  let minute = 0;
  return () => new Date(Date.UTC(2026, 11, 11, 12, minute++));
}

export const opening = {step: 'opening', book: 'docks', version: 1, page: 1};
export const campus = {step: 'campus', book: 'campus', version: 1, page: 1};
export const comparison = {step: 'campus', book: 'docks', version: 1, page: 2};
export const alumni = {step: 'alumni', book: 'alumni', version: 1, page: 1};

export function direct(store, mode = 'remote') {
  const id = store.open(mode);
  let number = 0;
  const act = (name, input) =>
    store.perform(id, name, 'local-' + String(++number).padStart(4, '0'), {revision: store.read(id).revision, ...input});
  return {
    id,
    read: revision => store.read(id, revision),
    act,
    cite(ref, explanation = '核对原文和研学问题', paragraph = 1) {
      act('mark', ref);
      act('note', {...ref, explanation, paragraph});
    },
  };
}

export function completeOpening(lesson) {
  lesson.cite(opening);
  return lesson.act('complete', {step: opening.step});
}

export async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'reading-trail-'));
  t.after(() => rm(path, {recursive: true, force: true}));
  return path;
}

export async function listening(t, assets, clock = fixedClock()) {
  const store = sessions(':memory:', clock);
  const running = server(store, assets);
  running.listen(0, '127.0.0.1');
  await once(running, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => running.close(error => error ? reject(error) : resolve()));
    store.close();
  });
  const origin = 'http://127.0.0.1:' + running.address().port;
  async function seat(mode) {
    const response = await fetch(origin + '/api/enrol', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({mode}),
    });
    assert.equal(response.status, 201);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    let next = 0;
    let version = 0;
    const get = (url, headers = {}) => fetch(origin + url, {headers: {cookie, ...headers}});
    async function act(name, data, key = 'http-' + ++next + '-request', revision = version) {
      const reply = await fetch(origin + '/api/act/' + name, {
        method: 'POST',
        headers: {cookie, 'content-type': 'application/json', 'x-request': key},
        body: JSON.stringify({...data, revision}),
      });
      const body = await reply.json();
      if (reply.ok) version = Math.max(version, body.revision);
      return {status: reply.status, body};
    }
    return {get, act, cookie};
  }
  return {origin, seat, clock};
}
