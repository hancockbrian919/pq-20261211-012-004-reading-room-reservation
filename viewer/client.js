export class RequestError extends Error {
  constructor(status, response) {
    super(response.message || '研学服务暂不可用');
    this.status = status;
    this.code = response.error;
  }
}

export async function query(path, options = {}) {
  const response = await fetch('/api/' + path, options);
  const payload = await response.json();
  if (!response.ok) throw new RequestError(response.status, payload);
  return payload;
}

export function post(data, headers = {}) {
  return {
    method: 'POST',
    headers: {'content-type': 'application/json', ...headers},
    body: JSON.stringify(data),
  };
}

export function leafPath(ref) {
  return 'leaf/' + ref.book + '/' + ref.version + '/' + ref.page;
}

export function commandSender(startRevision, published) {
  let pending = null;
  return {
    blocked: () => pending !== null,
    async send(action, input) {
      if (pending) throw new Error('还有一笔操作待确认');
      pending = {action, id: crypto.randomUUID(), payload: {...input, revision: startRevision()}, running: false};
      return this.retry();
    },
    async retry() {
      const command = pending;
      if (!command || command.running) return;
      command.running = true;
      try {
        const result = await query('act/' + command.action, post(command.payload, {'x-request': command.id}));
        pending = null;
        published(result);
        return result;
      } catch (error) {
        if (error instanceof RequestError && error.status < 500) pending = null;
        throw error;
      } finally {
        command.running = false;
      }
    },
  };
}
