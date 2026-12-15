#!/usr/bin/env python3
"""Record how much the production PC is used, to size a move off this PC.

`sample` appends one line of cumulative counters (CPU time of the app, jobs, tunnel
and DB containers; tunnel requests and bytes; image and DB folder sizes). `report`
turns them into per-day use and a 30-day estimate, then adds the per-route breakdown
the gateway saves (route-usage.mjs). It changes nothing in the app. Run as root in
the systemd mount namespace (see README).

Do not run `sample` from a new tuat-* systemd unit: the app and backup refuse to run
while any unlisted tuat-*.service exists (2026-12-13 outage).
"""
import datetime as dt
import json
import os
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path('/var/lib/tuat-local')
HOME = ROOT / 'usage'
DATA = HOME / 'samples.jsonl'
DOCKER = ['/usr/bin/docker', '--host', 'unix:///run/tuat-local/docker.sock']
SERVICES = {'app': 'tuat-local-app', 'jobs': 'tuat-local-jobs', 'tunnel': 'tuat-local-tunnel'}
CONTAINERS = {'db': 'tuat-local-db', 'rest': 'tuat-local-rest', 'auth': 'tuat-local-auth'}
METRICS = 'http://127.0.0.1:18305/metrics'
JST = dt.timezone(dt.timedelta(hours=9))
# Free-plan figures checked 2026-12-13. Recheck the official pages before deciding.
LIMITS = {
    'vercel_cpu_h': 4, 'vercel_requests': 1_000_000,
    'cloudrun_cpu_h': 50, 'cloudrun_requests': 2_000_000,
    'supabase_egress_gb': 5, 'supabase_db_mb': 500, 'supabase_files_gb': 1,
}


def run(args):
    return subprocess.run(args, capture_output=True, text=True, timeout=30, check=True).stdout


def folder_bytes(path):
    total = 0
    for base, _, files in os.walk(path):
        for name in files:
            try:
                total += os.lstat(os.path.join(base, name)).st_size
            except OSError:
                pass
    return total


def container_cpu_ns():
    out = {}
    for key, name in CONTAINERS.items():
        try:
            pid = run(DOCKER + ['inspect', '--format', '{{.State.Pid}}', name]).strip()
            group = Path(f'/proc/{pid}/cgroup').read_text().strip().split('::', 1)[1]
            stat = (Path('/sys/fs/cgroup' + group) / 'cpu.stat').read_text()
            out[key] = int(re.search(r'^usage_usec (\d+)', stat, re.M).group(1)) * 1000
        except Exception:  # A stopped container is recorded as missing, not as 0.
            out[key] = None
    return out


def tunnel_counters():
    text = urllib.request.urlopen(METRICS, timeout=10).read().decode()
    def total(name):
        return sum(float(v) for v in re.findall(rf'^{name}(?:{{[^}}]*}})? (\S+)$', text, re.M))
    return {'req': int(total('cloudflared_tunnel_total_requests')),
            'sent': int(total('quic_client_sent_bytes')),
            'recv': int(total('quic_client_receive_bytes'))}


def take_sample():
    cpu = {}
    for key, unit in SERVICES.items():
        value = run(['/usr/bin/systemctl', 'show', unit, '-p', 'CPUUsageNSec', '--value']).strip()
        cpu[key] = int(value) if value.isdigit() else None
    cpu.update(container_cpu_ns())
    try:
        tunnel = tunnel_counters()
    except Exception:
        tunnel = {'req': None, 'sent': None, 'recv': None}
    return {'t': int(dt.datetime.now(dt.timezone.utc).timestamp()), 'cpu': cpu, **tunnel,
            'images': folder_bytes(ROOT / 'images'), 'db': folder_bytes(ROOT / 'db')}


def delta(prev, cur):
    """Growth of a counter; after a restart the counter starts again from 0."""
    if prev is None or cur is None:
        return 0
    return cur - prev if cur >= prev else cur


def per_day(samples):
    days = {}
    for prev, cur in zip(samples, samples[1:]):
        day = dt.datetime.fromtimestamp(cur['t'], JST).date().isoformat()
        d = days.setdefault(day, {'req': 0, 'sent': 0, 'recv': 0, 'cpu': {}, 'hours': 0.0})
        d['hours'] += (cur['t'] - prev['t']) / 3600
        for key in ('req', 'sent', 'recv'):
            d[key] += delta(prev.get(key), cur.get(key))
        for key in set(prev['cpu']) | set(cur['cpu']):
            d['cpu'][key] = d['cpu'].get(key, 0) + delta(prev['cpu'].get(key), cur['cpu'].get(key))
        d['images'], d['db'] = cur['images'], cur['db']
    return days


def report(samples, out=sys.stdout):
    if len(samples) < 2:
        print('まだ記録が足りません（15分ごとに1件たまります）。', file=out)
        return
    days = per_day(samples)
    print('日付        記録h  リクエスト  送信MB  受信MB  アプリCPU分  DB系CPU分  定期処理CPU分', file=out)
    for day, d in sorted(days.items()):
        c = d['cpu']
        db = sum(c.get(k, 0) for k in CONTAINERS)
        print(f"{day}  {d['hours']:5.1f}  {d['req']:10d}  {d['sent']/1e6:6.0f}  {d['recv']/1e6:6.0f}"
              f"  {c.get('app', 0)/6e10:11.1f}  {db/6e10:9.1f}  {c.get('jobs', 0)/6e10:13.1f}", file=out)
    full = {k: v for k, v in days.items() if v['hours'] >= 23}
    if not full:
        print('\n丸1日分の記録がまだないので、30日の見込みは出していません。', file=out)
        return
    n = len(full)
    avg = lambda f: sum(f(v) for v in full.values()) / n
    req = avg(lambda v: v['req']) * 30
    sent_gb = avg(lambda v: v['sent']) * 30 / 1e9
    app_h = avg(lambda v: v['cpu'].get('app', 0)) * 30 / 3.6e12
    jobs_h = avg(lambda v: v['cpu'].get('jobs', 0)) * 30 / 3.6e12
    last = samples[-1]
    ms_per_req = app_h * 3.6e6 / req if req else 0
    L = LIMITS
    print(f'\n30日の見込み（丸1日の記録 {n} 日分の平均から）', file=out)
    print(f'  リクエスト   {req:12,.0f}  Vercel無料 {L["vercel_requests"]:,} / Cloud Run無料 {L["cloudrun_requests"]:,}', file=out)
    print(f'  アプリCPU    {app_h:10.1f} h  Vercel無料 {L["vercel_cpu_h"]} h / Cloud Run無料 約{L["cloudrun_cpu_h"]} h'
          f'（1リクエスト平均 {ms_per_req:.0f} ms）', file=out)
    print(f'  定期処理CPU  {jobs_h:10.1f} h  クラウドでは別の仕組みで動かす分', file=out)
    print(f'  送信量       {sent_gb:10.1f} GB Supabase無料の通信量 {L["supabase_egress_gb"]} GB（上限の目安。'
          'アプリ経由の通信をすべて含む）', file=out)
    print(f'  DBフォルダ   {last["db"]/1e6:10.0f} MB  画像 {last["images"]/1e6:.0f} MB'
          f'（Supabase無料 DB {L["supabase_db_mb"]} MB / ファイル {L["supabase_files_gb"]} GB。'
          'DBフォルダは索引や更新履歴を含むので実データより大きい）', file=out)


def route_category(key):
    method, _, rest = key.partition(' ')
    if rest.startswith('/api/pc-supabase/'):
        return 'DB中継（ブラウザ→DB）'
    if rest.endswith(' action'):
        return '保存（Server Action）'
    if rest.endswith(' rsc'):
        return '画面（アプリ内の移動）'
    if rest.startswith('/api/'):
        return 'API（その他）'
    if rest.startswith('/_next/') or method != 'GET':
        return 'その他'
    return '画面（最初の表示）'


def measured_cpu(doc, r):
    """(requests whose CPU was measured, their CPU us) for one route of one saved file.

    version 3 records this per route. version 2 has only a file-wide cpuKnown flag: if a
    read failed, which requests were measured is unknown, so none count. version 1 measured
    only requests that ran alone (soloN); fewer than 3 is too few to average.
    """
    if 'cpuN' in r:
        return r['cpuN'], r.get('cpuUs', 0)
    if 'cpuUs' in r:
        return (r.get('n', 0), r['cpuUs']) if doc.get('cpuKnown', True) else (0, 0)
    if r.get('soloN', 0) >= 3:
        return r['soloN'], r['soloCpuUs']
    return 0, 0


def merge_routes(files):
    routes, first, last = {}, None, None
    for doc in files:
        first = min(first or doc['startedAt'], doc['startedAt'])
        last = max(last or doc['updatedAt'], doc['updatedAt'])
        for key, r in doc['routes'].items():
            m = routes.setdefault(key, dict.fromkeys(('n', 'wallMs', 'bytes', 'err', 'cpuN', 'cpuUs'), 0))
            for field in ('n', 'wallMs', 'bytes', 'err'):
                m[field] += r.get(field, 0)
            cpu_n, cpu_us = measured_cpu(doc, r)
            m['cpuN'] += cpu_n
            m['cpuUs'] += cpu_us
    return routes, first, last


def estimated_cpu(r):
    """All requests of a route, at the average of its measured ones; None when none were measured."""
    return r['cpuUs'] / r['cpuN'] * r['n'] if r['cpuN'] else None


def route_report(files, out=sys.stdout):
    routes, first, last = merge_routes(files)
    if not routes:
        print('\n経路ごとの記録はまだありません（アプリの再起動後から5分ごとに保存）。', file=out)
        return
    total_n = sum(r['n'] for r in routes.values())
    total_measured = sum(r['cpuN'] for r in routes.values())
    estimates = {key: estimated_cpu(r) for key, r in routes.items()}
    total_cpu = sum(e for e in estimates.values() if e) or 1
    print(f'\n経路ごとの内訳（{first[:16]} 〜 {last[:16]} UTC、{total_n:,} 件。'
          f'CPUを計測できたのは {total_measured:,} 件 = {total_measured/total_n:.1%}）', file=out)
    print('  推定CPUの限界: 同時に処理中のリクエストで等分した値で、何も処理していない間のCPUは含まない。'
          '\n  未計測のリクエストは0ではなく、同じ経路の計測済みの平均で補う。計測済みが1件もない経路は推定CPUに入らない。', file=out)
    unknown_files = sum(1 for doc in files if doc.get('cpuKnown') is False and doc.get('version') == 2)
    if unknown_files:
        print(f'  CPUを読めなかった時期のある旧形式の記録 {unknown_files} 個は、どれが計測済みか分からないためCPUを使っていない。', file=out)
    cats = {}
    for key, r in routes.items():
        c = cats.setdefault(route_category(key), [0, 0, 0.0, 0])
        c[0] += r['n']; c[1] += r['cpuN']; c[2] += estimates[key] or 0; c[3] += r['bytes']
    print('  種類                     件数   割合  CPU計測   推定CPU分  割合   送信MB', file=out)
    for name, (n, measured, cpu, sent) in sorted(cats.items(), key=lambda kv: -kv[1][2]):
        cpu_text = f'{cpu/6e7:10.1f} {cpu/total_cpu:6.1%}' if measured else f'{"未計測":>8} {"":6}'
        print(f'  {name:<20} {n:9,d} {n/total_n:6.1%} {measured/n:7.0%} {cpu_text} {sent/1e6:8.1f}', file=out)
    print('\n  推定CPUの多い経路                                   件数  CPU計測  CPU/件ms  送信KB/件', file=out)
    ranked = sorted((kv for kv in routes.items() if estimates[kv[0]]), key=lambda kv: -estimates[kv[0]])
    for key, r in ranked[:15]:
        print(f'  {key[:50]:<50} {r["n"]:7,d} {r["cpuN"]/r["n"]:7.0%} {r["cpuUs"]/r["cpuN"]/1000:9.1f}'
              f' {r["bytes"]/r["n"]/1000:10.1f}', file=out)
    unmeasured = sum(r['n'] for r in routes.values() if not r['cpuN'])
    if unmeasured:
        print(f'  CPUを1件も計測できなかった経路の件数: {unmeasured:,} 件（推定CPUに含まない）', file=out)


def load_routes():
    files = []
    for path in sorted(ROOT.glob('host-state-*/route-usage-*.json')):
        try:
            files.append(json.loads(path.read_text()))
        except (OSError, ValueError):
            pass
    return files


def load():
    if not DATA.exists():
        return []
    return [json.loads(line) for line in DATA.read_text().splitlines() if line.strip()]


def main(argv):
    command = argv[1] if len(argv) > 1 else ''
    if command == 'sample':
        if not os.path.ismount(ROOT):
            sys.exit(f'{ROOT} is not mounted')
        HOME.mkdir(mode=0o700, exist_ok=True)
        with DATA.open('a') as f:
            f.write(json.dumps(take_sample(), separators=(',', ':')) + '\n')
    elif command == 'report':
        report(load())
        route_report(load_routes())
    else:
        sys.exit('usage: usage.py sample|report')


if __name__ == '__main__':
    main(sys.argv)
