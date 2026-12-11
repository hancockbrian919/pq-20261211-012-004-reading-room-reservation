import {createHash} from 'node:crypto';
import {catalogPage, readingPage, allowed} from '../collection/access.js';
import {locator} from '../collection/books.js';
import {facsimile} from '../collection/facsimile.js';
import {requireThat} from '../trail/requirements.js';
import {reading, activeStop, trailed} from '../trail/progress.js';
import {modes} from '../trail/course.js';
import {downloadable, outline, section} from '../portfolio/packet.js';

function findPage(mode, book, version, number) {
  const raw = locator(book, Number(version), Number(number));
  requireThat(raw, 'missing', '文献页不存在', 404);
  requireThat(allowed(raw, mode), 'not_available', '此演示席无该页的查阅资格', 403);
  return raw;
}

function bytes(leaf, request, response, send) {
  const data = facsimile(leaf);
  const etag = '"' + createHash('sha256').update(data).digest('hex') + '"';
  const headers = {etag, 'cache-control': 'private, no-cache', vary: 'Cookie'};
  if (request.headers['if-none-match'] === etag) {
    response.writeHead(304, headers);
    response.end();
    return;
  }
  send(response, 200, 'image/png', data, {...headers, 'content-length': data.length});
}

export function browse(request, response, url, state, send, json) {
  const {pathname} = url;
  if (pathname === '/api/trail') {
    const options = Object.entries(modes).map(([id, name]) => ({id, name}));
    return json(response, 200, state
      ? {mode: state.mode, modeName: modes[state.mode], options, active: activeStop(state), revision: state.revision,
         steps: trailed(state), issued: Boolean(state.portfolio)}
      : {options, steps: [], mode: null});
  }
  requireThat(state, 'not_enrolled', '请先选择研学席', 401);
  const step = pathname.match(/^\/api\/step\/([a-z]+)$/u);
  if (step) return json(response, 200, reading(state, step[1]));
  const volume = pathname.match(/^\/api\/catalog\/([a-z]+)\/(\d+)$/u);
  if (volume) {
    const result = catalogPage(volume[1], Number(volume[2]), state.mode);
    requireThat(result, 'missing', '文献卷不存在', 404);
    return json(response, 200, result);
  }
  const page = pathname.match(/^\/api\/leaf\/([a-z]+)\/(\d+)\/(\d+)(\.png)?$/u);
  if (page) {
    const leaf = findPage(state.mode, page[1], page[2], page[3]);
    if (page[4]) return bytes(leaf, request, response, send);
    return json(response, 200, readingPage(leaf.book, leaf.version, leaf.page, state.mode));
  }
  const privatePacket = pathname.match(/^\/api\/portfolio(\/([a-z]+)|\.txt)?$/u);
  requireThat(privatePacket, 'missing', '查询入口不存在', 404);
  requireThat(state.portfolio, 'no_portfolio', '还未生成完成册', 404);
  if (privatePacket[1] === '.txt') {
    return send(response, 200, 'text/plain; charset=utf-8', downloadable(state.portfolio), {
      'cache-control': 'no-store', 'content-disposition': 'attachment; filename="P-001.txt"',
    });
  }
  return json(response, 200, privatePacket[2]
    ? section(state.portfolio, privatePacket[2])
    : outline(state.portfolio));
}
