import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, join} from 'node:path';
import {browse} from './reading-endpoints.js';
import {historicalStation, historicalSummary} from '../trail/history.js';
import {Denied, requireThat} from '../trail/requirements.js';

const mimes = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};

function send(response, code, type, body, headers = {}) {
  response.writeHead(code, {'content-type': type, ...headers});
  response.end(body);
}

function json(response, code, item, headers = {}) {
  send(response, code, 'application/json; charset=utf-8', JSON.stringify(item),
    {'cache-control': 'no-store', ...headers});
}

async function payload(request) {
  requireThat(request.headers['content-type']?.split(';')[0] === 'application/json',
    'wrong_type', '办理使用 JSON', 415);
  const parts = [];
  let total = 0;
  for await (const piece of request) {
    total += piece.length;
    if (total <= 8192) parts.push(piece);
  }
  requireThat(total <= 8192, 'too_large', '操作内容超长', 413);
  let value;
  try {
    value = JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new Denied('bad_json', '无法解析请求内容', 400);
  }
  requireThat(value && typeof value === 'object' && !Array.isArray(value), 'bad_data', '须提供办理对象', 400);
  return value;
}

function identify(request) {
  const entry = request.headers.cookie?.split(';').map(cell => cell.trim()).find(cell => cell.startsWith('trail_id='));
  const id = entry?.slice(9);
  return id && /^[a-f0-9-]{36}$/u.test(id) ? id : null;
}

function revision(url) {
  const raw = url.searchParams.get('revision');
  if (raw === null) return null;
  requireThat(/^\d+$/u.test(raw) && Number.isSafeInteger(Number(raw)), 'bad_revision', '路线版次无效', 400);
  return Number(raw);
}

async function staticFile(request, response, url, directory) {
  const relative = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  requireThat(request.method === 'GET' && /^(?:chunks\/)?[\w-]+\.(?:html|js|css)$/u.test(relative),
    'missing', '静态资源不存在', 404);
  const body = await readFile(join(directory, relative)).catch(error => {
    if (error.code === 'ENOENT') throw new Denied('missing', '静态资源不存在', 404);
    throw error;
  });
  send(response, 200, mimes[extname(relative)], body, {
    'content-length': body.length, 'cache-control': relative.startsWith('chunks/') ?
      'public, max-age=31536000, immutable' : 'no-cache',
  });
}

export function server(store, assets) {
  return createServer(async (request, response) => {
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('content-security-policy',
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/api/enrol') {
        requireThat(request.method === 'POST', 'wrong_method', '用办理入口选择研学席', 405);
        const {mode} = await payload(request);
        const id = store.open(mode);
        return json(response, 201, {mode}, {'set-cookie': `trail_id=${id}; HttpOnly; SameSite=Strict; Path=/`});
      }
      const id = identify(request);
      const command = url.pathname.match(/^\/api\/act\/([a-z]+)$/u);
      if (command) {
        requireThat(request.method === 'POST', 'wrong_method', '办理需要 POST', 405);
        requireThat(id, 'not_enrolled', '请先选择研学席', 401);
        const result = store.perform(id, command[1], request.headers['x-request'], await payload(request));
        return json(response, result.replayed ? 200 : 201, result);
      }
      if (url.pathname.startsWith('/api/')) {
        requireThat(request.method === 'GET', 'wrong_method', '查询需要读取请求', 405);
        const version = revision(url);
        const history = url.pathname.match(/^\/api\/history(?:\/([a-z]+))?$/u);
        if (history) {
          requireThat(id, 'not_enrolled', '请先选择研学席', 401);
          const current = store.read(id);
          const selected = version === null || version === current.revision ? current : store.read(id, version);
          return json(response, 200, history[1]
            ? historicalStation(selected, current, history[1])
            : historicalSummary(selected, current));
        }
        return browse(request, response, url, id ? store.read(id, version) : null,
          {store, id}, send, json);
      }
      await staticFile(request, response, url, assets);
    } catch (error) {
      if (error instanceof Denied) return json(response, error.status, {error: error.code, message: error.message, details: error.details});
      console.error(error);
      json(response, 500, {error: 'unavailable', message: '暂时无法完成研学操作'});
    }
  });
}
