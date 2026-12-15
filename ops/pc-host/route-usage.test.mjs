import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRouteUsage, routeKey } from './route-usage.mjs';

test('route keys drop queries and personal ids but keep table and page names', () => {
  assert.equal(routeKey('GET', '/api/pc-supabase/rest/v1/profiles?id=eq.1'), 'GET /api/pc-supabase/rest/v1/profiles');
  assert.equal(routeKey('POST', '/api/pc-supabase/auth/v1/token?grant_type=refresh_token'), 'POST /api/pc-supabase/auth/v1/token');
  assert.equal(routeKey('GET', '/api/pc-supabase/storage/v1/object/public/a/b.png'), 'GET /api/pc-supabase/storage/v1/object');
  assert.equal(routeKey('GET', '/members/0f8fad5b-d9cb-469f-a165-70867728950e/records'), 'GET /members/:id/records');
  assert.equal(routeKey('GET', '/competitions/123/entry', { rsc: '1' }), 'GET /competitions/:id/entry rsc');
  assert.equal(routeKey('POST', '/practice', { 'next-action': 'abc' }), 'POST /practice action');
  assert.equal(routeKey('GET', '/_next/image?url=x'), 'GET /_next/image');
  assert.equal(routeKey('GET', '/u/someone@example.com'), 'GET /u/:id');
  assert.equal(routeKey('GET', '/manifest.json'), 'GET /manifest.json');
});

test('CPU growth is split evenly among requests in flight, and the totals are written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-usage-'));
  try {
    let cpu = 0, clock = Date.parse('2026-12-13T00:00:00Z');
    const usage = createRouteUsage({ directory: dir, readCpu: () => cpu, now: () => clock, flushMs: 1e9 });
    const a = usage.begin({ method: 'GET', url: '/', headers: {} });
    cpu += 40_000; clock += 50;
    usage.end(a, 200, 1000);
    const b = usage.begin({ method: 'GET', url: '/', headers: {} });
    const c = usage.begin({ method: 'GET', url: '/x', headers: {} });
    cpu += 90_000; clock += 10;
    usage.end(b, 200, 10); usage.end(c, 503, 0);
    usage.end(c, 200, 0); // ending twice is ignored
    usage.close();
    const saved = JSON.parse(readFileSync(usage.file, 'utf8'));
    assert.deepEqual(saved.routes['GET /'], { n: 2, wallMs: 60, bytes: 1010, err: 0, cpuN: 2, cpuUs: 85_000 });
    assert.deepEqual(saved.routes['GET /x'], { n: 1, wallMs: 10, bytes: 0, err: 1, cpuN: 1, cpuUs: 45_000 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an unreadable CPU counter still records counts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-usage-'));
  try {
    const usage = createRouteUsage({ directory: dir, readCpu: () => null, flushMs: 1e9 });
    usage.end(usage.begin({ method: 'GET', url: '/', headers: {} }), 200, 5);
    usage.close();
    const saved = JSON.parse(readFileSync(usage.file, 'utf8'));
    assert.equal(saved.cpuKnown, false); assert.equal(saved.version, 3);
    assert.deepEqual(saved.routes['GET /'], { n: 1, wallMs: saved.routes['GET /'].wallMs, bytes: 5, err: 0, cpuN: 0, cpuUs: 0 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a request that saw a failed CPU read is counted but not as measured, and its partial CPU is dropped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'route-usage-'));
  try {
    let cpu = 0;
    const usage = createRouteUsage({ directory: dir, readCpu: () => cpu, flushMs: 1e9 });
    const a = usage.begin({ method: 'GET', url: '/a', headers: {} });
    cpu += 10_000;
    const b = usage.begin({ method: 'GET', url: '/b', headers: {} }); // a gets 10 ms
    cpu = null;
    const c = usage.begin({ method: 'GET', url: '/c', headers: {} }); // read fails while a and b run; c starts unmeasured
    cpu = 50_000;
    usage.end(a, 200, 0);
    const d = usage.begin({ method: 'GET', url: '/d', headers: {} }); // counter readable again
    cpu += 20_000;
    usage.end(b, 200, 0); usage.end(c, 200, 0); usage.end(d, 200, 0);
    usage.close();
    const { cpuKnown, routes } = JSON.parse(readFileSync(usage.file, 'utf8'));
    assert.equal(cpuKnown, false);
    for (const key of ['GET /a', 'GET /b', 'GET /c']) assert.deepEqual([routes[key].n, routes[key].cpuN, routes[key].cpuUs], [1, 0, 0], key);
    assert.deepEqual([routes['GET /d'].cpuN, routes['GET /d'].cpuUs], [1, Math.round(20_000 / 3)]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
