const internalKinds = ['Document', 'Stylesheet', 'Script', 'Image', 'Fetch', 'XHR'];

export function resourceKind(path, type) {
  if (path.startsWith('/api/leaf/')) return path.endsWith('.png') ? 'facsimile' : 'transcript';
  if (path.startsWith('/api/portfolio')) return 'portfolio';
  if (path.startsWith('/api/')) return 'workspace';
  if (path.endsWith('.js') || type === 'Script') return 'javascript';
  if (path.endsWith('.css')) return 'stylesheet';
  return 'document';
}

export async function instrument(context, page, origin, conditions) {
  const session = await context.newCDPSession(page);
  let stage = 'initial';
  const requests = new Map();
  const completed = [];
  await session.send('Network.enable');
  await session.send('Performance.enable');
  await session.send('Network.setCacheDisabled', {cacheDisabled: true});
  await session.send('Network.emulateNetworkConditions', {offline: false, ...conditions.network});
  await session.send('Emulation.setCPUThrottlingRate', {rate: conditions.cpu});

  session.on('Network.requestWillBeSent', event => {
    const url = new URL(event.request.url);
    if (url.origin !== origin || !internalKinds.includes(event.type)) return;
    requests.set(event.requestId, {
      stage, path: url.pathname, method: event.request.method, type: resourceKind(url.pathname, event.type),
      started: event.timestamp,
    });
  });
  session.on('Network.responseReceived', event => {
    const row = requests.get(event.requestId);
    if (row) {
      row.status = event.response.status;
      row.firstByteMs = Math.round((event.timestamp - row.started) * 1000);
    }
  });
  session.on('Network.loadingFinished', event => {
    const row = requests.get(event.requestId);
    if (!row) return;
    completed.push({...row, wireBytes: event.encodedDataLength,
      durationMs: Math.round((event.timestamp - row.started) * 1000)});
    requests.delete(event.requestId);
  });
  session.on('Network.loadingFailed', event => {
    const row = requests.get(event.requestId);
    if (!row) return;
    completed.push({...row, failure: event.errorText, wireBytes: 0,
      durationMs: Math.round((event.timestamp - row.started) * 1000)});
    requests.delete(event.requestId);
  });

  await page.addInitScript(() => {
    window.trailMetrics = {shifts: [], paints: {}};
    const supported = PerformanceObserver.supportedEntryTypes;
    if (supported.includes('layout-shift')) {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.trailMetrics.shifts.push({time: entry.startTime, score: entry.value});
        }
      }).observe({type: 'layout-shift', buffered: true});
    }
    if (supported.includes('paint')) {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) window.trailMetrics.paints[entry.name] = entry.startTime;
      }).observe({type: 'paint', buffered: true});
    }
  });

  async function capture() {
    const {metrics} = await session.send('Performance.getMetrics');
    const client = await page.evaluate(() => ({
      ...window.trailMetrics,
      width: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      now: performance.now(),
    }));
    const times = Object.fromEntries(
      metrics.filter(metric => ['ScriptDuration', 'TaskDuration', 'LayoutDuration', 'JSHeapUsedSize'].includes(metric.name))
        .map(metric => [metric.name, metric.value]));
    return {requests: [...completed], openRequests: [...requests.values()], times, client};
  }

  return {stage: name => { stage = name; }, capture};
}

export function stageTotals(rows) {
  const totals = {};
  for (const row of rows) {
    const bucket = totals[row.stage] ??= {count: 0, bytes: 0, categories: {}};
    const type = bucket.categories[row.type] ??= {count: 0, bytes: 0};
    type.count++;
    type.bytes += row.wireBytes;
    bucket.count++;
    bucket.bytes += row.wireBytes;
  }
  return totals;
}

export function layoutScore(shifts) {
  let max = 0;
  let total = 0;
  let first = -Infinity;
  let previous = -Infinity;
  for (const {time, score} of shifts) {
    if (time - previous >= 1000 || time - first >= 5000) {
      total = 0;
      first = time;
    }
    total += score;
    max = Math.max(max, total);
    previous = time;
  }
  return max;
}

export function waterfall(rows) {
  const since = rows[0]?.started ?? 0;
  return rows.map(({started, ...request}) => ({
    offsetMs: Math.max(0, Math.round((started - since) * 1000)),
    ...request,
  }));
}
