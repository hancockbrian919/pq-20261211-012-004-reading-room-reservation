import {resolve} from 'node:path';
import {sessions} from './sessions.js';
import {server} from './server.js';

const build = process.env.TRAIL_BUILD ?? 'split';
if (!['single', 'split'].includes(build)) throw new Error('不支持此构建类型');
const store = sessions(process.env.TRAIL_DB ?? 'trail.sqlite');
const running = server(store, resolve('dist', build));
running.listen(Number(process.env.PORT ?? 8080), '127.0.0.1', () =>
  console.log('馆藏研学导览台 http://127.0.0.1:' + running.address().port));
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => running.close(() => store.close()));
}
