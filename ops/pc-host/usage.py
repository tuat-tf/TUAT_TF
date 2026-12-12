#!/usr/bin/env python3
"""Record how much the production PC is used, to size a move off this PC.

Every 15 minutes `sample` appends one line of cumulative counters (CPU time of the
app, jobs, tunnel and DB containers; tunnel requests and bytes; image and DB folder
sizes). `report` turns them into per-day use and a 30-day estimate. It changes
nothing in the app. Run as root inside WSL:

  python3 -I /mnt/d/TUAT_TF/ops/pc-host/usage.py install    # copy + start the timer
  python3 -I /var/lib/tuat-local/usage/usage.py report
  python3 -I /mnt/d/TUAT_TF/ops/pc-host/usage.py uninstall  # stop; keeps the data
"""
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path('/var/lib/tuat-local')
HOME = ROOT / 'usage'
DATA = HOME / 'samples.jsonl'
UNIT_DIR = Path('/etc/systemd/system')
UNIT = 'tuat-local-usage'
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


def merge_routes(files):
    routes, first, last = {}, None, None
    for doc in files:
        first = min(first or doc['startedAt'], doc['startedAt'])
        last = max(last or doc['updatedAt'], doc['updatedAt'])
        for key, r in doc['routes'].items():
            m = routes.setdefault(key, dict.fromkeys(('n', 'wallMs', 'bytes', 'err', 'soloN', 'soloCpuUs'), 0))
            for field in m:
                m[field] += r.get(field, 0)
    return routes, first, last


def route_report(files, out=sys.stdout):
    routes, first, last = merge_routes(files)
    if not routes:
        print('\n経路ごとの記録はまだありません（アプリの再起動後から5分ごとに保存）。', file=out)
        return
    def cpu_us(r):  # Estimated from requests that ran alone; None when too few.
        return r['n'] * r['soloCpuUs'] / r['soloN'] if r['soloN'] >= 3 else None
    total_n = sum(r['n'] for r in routes.values())
    known = {k: cpu_us(r) for k, r in routes.items()}
    total_cpu = sum(v for v in known.values() if v) or 1
    print(f'\n経路ごとの内訳（{first[:16]} 〜 {last[:16]} UTC、{total_n:,} 件。CPUは単独で処理された'
          f' {sum(r["soloN"] for r in routes.values()):,} 件からの推定）', file=out)
    cats = {}
    for key, r in routes.items():
        c = cats.setdefault(route_category(key), [0, 0.0, 0])
        c[0] += r['n']; c[1] += known[key] or 0; c[2] += r['bytes']
    print('  種類                     件数   割合   推定CPU分  割合   送信MB', file=out)
    for name, (n, cpu, sent) in sorted(cats.items(), key=lambda kv: -kv[1][1]):
        print(f'  {name:<20} {n:9,d} {n/total_n:6.1%} {cpu/6e7:10.1f} {cpu/total_cpu:6.1%} {sent/1e6:8.1f}', file=out)
    print('\n  推定CPUの多い経路                                   件数  CPU/件ms  送信KB/件', file=out)
    top = sorted(((k, r) for k, r in routes.items() if known[k]), key=lambda kv: -known[kv[0]])[:15]
    for key, r in top:
        print(f'  {key[:50]:<50} {r["n"]:7,d} {r["soloCpuUs"]/r["soloN"]/1000:9.1f} {r["bytes"]/r["n"]/1000:10.1f}', file=out)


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


SERVICE_TEXT = f"""[Unit]
Description=TUAT usage sample (measurement only)
ConditionPathIsMountPoint={ROOT}

[Service]
Type=oneshot
User=root
UMask=0077
Nice=10
ExecStart=/usr/bin/python3 -I {HOME}/usage.py sample
"""
TIMER_TEXT = f"""[Unit]
Description=TUAT usage sample every 15 minutes

[Timer]
OnCalendar=*:0/15
AccuracySec=1min
Unit={UNIT}.service

[Install]
WantedBy=timers.target
"""


def install():
    if not os.path.ismount(ROOT):
        sys.exit(f'{ROOT} is not mounted')
    HOME.mkdir(mode=0o700, exist_ok=True)
    shutil.copyfile(__file__, HOME / 'usage.py')
    (UNIT_DIR / f'{UNIT}.service').write_text(SERVICE_TEXT)
    (UNIT_DIR / f'{UNIT}.timer').write_text(TIMER_TEXT)
    run(['/usr/bin/systemctl', 'daemon-reload'])
    run(['/usr/bin/systemctl', 'enable', '--now', f'{UNIT}.timer'])
    run(['/usr/bin/systemctl', 'start', f'{UNIT}.service'])
    print('installed; samples:', len(load()))


def uninstall():
    subprocess.run(['/usr/bin/systemctl', 'disable', '--now', f'{UNIT}.timer'], check=False)
    for suffix in ('timer', 'service'):
        (UNIT_DIR / f'{UNIT}.{suffix}').unlink(missing_ok=True)
    run(['/usr/bin/systemctl', 'daemon-reload'])
    print(f'stopped; data kept in {DATA}')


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
    elif command == 'install':
        install()
    elif command == 'uninstall':
        uninstall()
    else:
        sys.exit('usage: usage.py sample|report|install|uninstall')


if __name__ == '__main__':
    main(sys.argv)
