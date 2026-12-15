import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Per-route request counts, time, bytes and CPU, to size a move off this PC.
// Measurement only: failures here never affect a request. CPU is the service cgroup's
// usage; at every request start and end the growth since the last event is split evenly
// among the requests then in flight. CPU while nothing is in flight is not attributed.
// A request counts as CPU-measured (cpuN) only if every read during it succeeded;
// cpuUs sums the measured requests only, so unmeasured ones are never recorded as 0 CPU.
const MAX_ROUTES = 400;
const ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9A-Za-z_-]{20,}|.*[@%].*)$/i;

export function routeKey(method, url, headers = {}) {
  let path;
  try { path = new URL(url, 'http://local').pathname; } catch { path = '/invalid'; }
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === '_next') path = '/_next/' + (parts[1] ?? '');
  else if (parts[0] === 'api' && parts[1] === 'pc-supabase') {
    const [service = '', version = '', name = ''] = parts.slice(2);
    path = '/api/pc-supabase/' + [service, version, service === 'storage' ? 'object' : (ID.test(name) ? ':id' : name)].filter(Boolean).join('/');
  } else path = '/' + parts.slice(0, 4).map(part => ID.test(part) ? ':id' : part).join('/');
  const kind = headers['next-action'] ? ' action' : headers.rsc === '1' ? ' rsc' : '';
  return `${String(method).slice(0, 8)} ${path}${kind}`;
}

export function cgroupCpuReader() {
  try {
    const group = readFileSync('/proc/self/cgroup', 'utf8').trim().split('::')[1];
    const file = `/sys/fs/cgroup${group}/cpu.stat`;
    const read = () => Number(/^usage_usec (\d+)$/m.exec(readFileSync(file, 'utf8'))[1]);
    read();
    return read;
  } catch { return () => null; }
}

export function createRouteUsage({ directory, readCpu = cgroupCpuReader(), now = () => Date.now(), flushMs = 300_000 }) {
  const startedAt = new Date(now()).toISOString();
  const file = resolve(directory, `route-usage-${startedAt.replace(/[-:.]/g, '')}.json`);
  const routes = Object.create(null);
  const active = new Set();
  let lastCpu = null, cpuKnown = true;
  const share = () => {
    const cpu = readCpu();
    const lost = cpu === null || lastCpu === null || cpu < lastCpu;
    if (cpu === null) cpuKnown = false;
    for (const entry of active) {
      if (lost) entry.measured = false;
      else entry.cpuUs += (cpu - lastCpu) / active.size;
    }
    lastCpu = cpu;
  };
  const begin = (req) => {
    share();
    const entry = { key: routeKey(req.method, req.url, req.headers), at: now(), cpuUs: 0, measured: lastCpu !== null };
    active.add(entry);
    return entry;
  };
  const end = (entry, status, bytes) => {
    if (!entry || !active.has(entry)) return;
    share();
    active.delete(entry);
    const key = entry.key in routes || Object.keys(routes).length < MAX_ROUTES ? entry.key : 'other';
    const r = routes[key] ??= { n: 0, wallMs: 0, bytes: 0, err: 0, cpuN: 0, cpuUs: 0 };
    r.n += 1; r.wallMs += now() - entry.at; r.bytes += bytes; if (status >= 500) r.err += 1;
    if (entry.measured) { r.cpuN += 1; r.cpuUs += Math.round(entry.cpuUs); }
  };
  const flush = () => {
    try {
      const temporary = `${file}.tmp`;
      writeFileSync(temporary, JSON.stringify({ version: 3, startedAt, updatedAt: new Date(now()).toISOString(), cpuKnown, routes }), { mode: 0o600 });
      renameSync(temporary, file);
    } catch { /* measurement only */ }
  };
  const timer = setInterval(flush, flushMs);
  timer.unref?.();
  const close = () => { clearInterval(timer); flush(); };
  return { begin, end, flush, close, file };
}
