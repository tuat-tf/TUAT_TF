# TUAT T&F

東京農工大学陸上競技部の部員向けアプリ。練習記録・予定・出欠・大会結果・ノートを共有する。

- 公開URL: https://app.tuat-tf.workers.dev
- 技術: Next.js 16 / React 19 / Tailwind CSS 4 / Supabase（PC内で自前運用）

この文書は人間（管理者・後任）向けの入口。AIへの作業規則は [AGENTS.md](AGENTS.md)。

---

## 1. 全体の構成

```
部員のスマホ
   │
Cloudflare（公開URL・入口）
   │  Tunnelでつなぐ
本番PC（このWindows PC）
   └─ WSL（Ubuntu）の暗号化された領域 /var/lib/tuat-local
        ├─ アプリ（Next.js）
        ├─ DB（PostgreSQL）・ログイン（Supabase Auth）・DB API
        ├─ 画像
        └─ 定期処理（Jobs）・毎日のバックアップ
                 │
           Google Drive（部活アカウント）に暗号化して保存
```

- データの正本は**この本番PCの中だけ**。ほかのPCの同名フォルダやDBは本番ではない。
- 本番用のDocker・DBは、通常のDockerとは別の専用のもの（`unix:///run/tuat-local/docker.sock`、DBコンテナは `tuat-local-db`）。
- WSL内の主なサービス（systemd）:

  | サービス | 役割 |
  |---|---|
  | `tuat-local-app` | アプリ本体 |
  | `tuat-local-jobs` | 定期処理（記録・大会・通知など） |
  | `tuat-local-backup.timer` | 毎日1回のバックアップ |
  | `tuat-local-tunnel` | Cloudflareとの接続 |
  | `tuat-local-docker` / `tuat-local-containerd` | 本番専用のDocker |

- Windows起動時は、タスクスケジューラの「TUAT Local Runtime」がWSLと上のサービスを起動する。
- 旧Vercel URLは案内用に残っているが、本番ではない。旧クラウドSupabaseは削除済み（2026-11-11）。旧R2も削除済み（2026-11-11）。旧中継は停止済み。どれも再開しない。
- アプリのコードは本番PCの構成だけに対応している（2026-11-11に、旧クラウドログイン・PC試験版・Vercel中継・R2画像の分岐を削除）。残してあるのは、旧Vercel URLで「URLが変わりました」と案内する分岐（`src/proxy.ts` の `VERCEL_ENV === "production"` と `vercel.json`）だけ。Vercel側のプロジェクトを消したら、この分岐も消してよい。
- Googleスプレッドシート連携はGAS（`gas/`）経由。現役は `gas/sync-clasp/Code.js`。`gas/combined.gs`（旧合体版）は使われている可能性があるため消さない。

## 2. 日常の運用

コマンドはすべて**本番PCのPowerShell**で実行する（管理者権限は不要）。

### 本番で動いている版を確かめる

https://app.tuat-tf.workers.dev/api/version を開く。`version` がGitのcommit SHA。

### 本番を更新する（本番反映）

1. 変更を `master` に入れてGitHubへpushする。
2. そのcommitのSHA（40桁）を確かめる: `git rev-parse HEAD`
3. 反映する:

```powershell
wsl -d Ubuntu -u root -- python3 -I -B /mnt/d/TUAT_TF/ops/pc-host/pc-release.py release <40桁のSHA>
```

ビルド・切替・起動確認まで自動で行い、起動しなければ元の版に戻す。終わったら `/api/version` が新しいSHAになっていることを確かめる。

- 計画だけ見る: `... pc-release.py switch <SHA>`（何も変えない）
- 古い版を片付ける: `... pc-release.py prune --keep 2`（確認のみ）→ `--execute` を付けて実行
- `package-lock.json` が変わった版は、本番PCにnpmを入れていないため `--node-modules <Linux用node_modulesのdir>` が必要（`package.json` だけの変更なら不要）。2026-11-11の用意の仕方: WSLの一般ユーザー（`ubuntu`）のホームに使い捨てフォルダを作り、その commit の `package.json` と `package-lock.json` だけを置いて、WSL の Node 24 で Windows 側の npm（`.../mise/installs/node/22.14.0/node_modules/npm/bin/npm-cli.js`）を `ci --ignore-scripts` で動かす。反映が済んだらそのフォルダは消してよい。
- 反映が済んだ版のフォルダ内で `git` コマンドを打たない（中身の照合が崩れ、次回起動を拒否する）。

### バックアップが動いているか確かめる

```powershell
wsl -d Ubuntu -u root -- systemctl show tuat-local-backup.service -p Result -p ExecMainExitTimestamp
```

`Result=success` と最近の日時が出ればよい。毎日1回、DB・ログイン情報・画像を暗号化してGoogle Driveへ保存し、読み戻しと別DBへの復元まで確認している。

### 利用量を見る（PCから移す検討用）

PC依存をなくす移し先（Supabase無料＋Vercel無料など）の無料枠に収まるかを判断するための計測。アプリの動作は変えない。

```powershell
wsl -d Ubuntu -u root -- nsenter -t 1 -m -- python3 -I /mnt/d/TUAT_TF/ops/pc-host/usage.py report
```

- 日ごとの量と30日の見込み（`/var/lib/tuat-local/usage/samples.jsonl` の記録から）。2026-12-13 00:00〜00:30の3件しかない。15分ごとに記録する `tuat-local-usage` ユニットを入れたが、本番を止めたので外した（下の「過去に起きたこと」）。続けるなら、手で `usage.py sample` を打つか、新しい `tuat-*` ユニットを作らない別の方法にする。上限の値は2026-12-13時点。決める前に公式の料金ページで確かめ直す。
- 続けて、経路ごとの内訳（DB中継・画面の最初の表示・アプリ内の移動・保存・API）の件数・推定CPU・送信量を出す。経路ごとの記録はアプリの入口（`ops/pc-host/gateway.mjs`）が `ops/pc-host/route-usage.mjs` で集め、5分ごとに `host-state-<版>/route-usage-<起動時刻>.json` へ保存する。URLのクエリやIDは捨て、表名や画面名だけを残す。CPUは同時に処理中のリクエストがないときだけ測るので、件数より少ない標本からの推定になる。本体は `ops/pc-host/usage.py`。判断がついたら、`route-usage.mjs` と入口の呼び出しは外してよい。

### DBの中身を見る（読み取りのみ）

```powershell
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
"BEGIN READ ONLY; SELECT count(*) FROM profiles; ROLLBACK;" | wsl -d Ubuntu -u root -- docker --host unix:///run/tuat-local/docker.sock exec -i tuat-local-db psql --host=/tmp --port=18304 -U supabase_admin -d postgres -X -q -P pager=off
```

- `BEGIN READ ONLY; ... ROLLBACK;` で囲むと、間違ってもデータは変わらない。
- Windows PowerShellでは、SQLに日本語を入れると文字化けする。列の別名などは英字にする。
- 予定を誰が作ったかは `practice_schedules.created_by`（`profiles.id`）で分かる。編集した人は記録されていない。

## 3. 止まったとき

1. `/api/version` が開くか確かめる。
2. 開かなければ、サービスの状態を見る:

```powershell
wsl -d Ubuntu -u root -- systemctl list-units --all --no-pager 'tuat-local*'
```

3. PCを再起動したあとなら、タスクスケジューラで「TUAT Local Runtime」が動いているか確かめる。再起動後は手で何も起動しなくても本番が戻る（2026-11-11に確認。起動の数秒後にタスクが始まり、サービスがすべて立ち上がった）。

**過去に起きたこと**
- 再起動後、前回の `backup-owner.lock` が残っていて起動に失敗したことがある。前のプロセスがもういないことを確かめてから外す必要がある。
- アプリを止めると監視がWSLのサービスやmountまで落としたことがある。計画的に止めるときは注意する。
- バックアップが失敗したままの状態で本番反映をしたら、反映の最後にバックアップがすぐ走り、定期処理（Jobs）の起動と重なって両方とも止まった（2026-11-11）。Jobs はバックアップのサービスが `failed` の間は起動しない。直し方: `systemctl reset-failed tuat-local-backup.service` → `systemctl start tuat-local-jobs.service`。そのあとバックアップが `periodic-prior-unknown-hold` で止まる場合は、中断が撮影の前だったこと（`/var/lib/tuat-local/backup-stage` が空、アプリと Jobs が動いている）を確かめてから、`/var/lib/tuat-local/backup/periodic-attempt.json` を `/var/lib/tuat-local/private/reviewed-backup-attempt-<日付>-<attemptId>/` へ移し（消さない。`installation-<版>` の中には置かない。次の本番反映が「想定外のファイル」として止まる）、`systemctl start tuat-local-backup.service` で1回走らせる。本番反映の最後には毎回バックアップが1回走る。反映の前にバックアップが `Result=success` であることを確かめておくと、この重なりは起きにくい。
- 起動タスクの結果は `D:\TUAT_TF\.contingency\...\windows-bootstrap-20261014\boot-current-result.json` にある（`phase":"held"` なら失敗、自動では再試行しない）。アプリの失敗は `/run/tuat-local-runtime/preflight.log` に、コマンドごとの終了コードとバイト数だけが残る（中身は残さない）。WSLは起動タスクが失敗すると十数秒で止まり、暗号化領域も閉じるので、調べる間は別に `wsl -d Ubuntu -u root -- sleep 600` を走らせてからタスクを手で再実行する。
- 2026-12-09、再起動後に起動しなかった。Ubuntuの自動更新で util-linux / mount が上がり、`host.json` に固定してある `/usr/bin/setpriv`・`unshare`・`mount` のハッシュと合わなくなって、アプリが「Application sandbox command changed」で起動を拒否した。`pc-release.py` は反映のたびに、dpkgが正規と確認できる場合だけこの3つを今のハッシュに更新するようにしたので、同じことが起きたら現在の master を `release` し直す（同じSHAは「already running」で拒否されるので、新しいcommitが要る）。反映のあと起動タスクを手で1回実行し、監視を戻す。
- 2026-12-05〜12-10、毎日のバックアップが `unsupported schema/table` で失敗し続けた。ローカルAIからDBを読む試作が、本番DBに `ai_local`・`ai_agent`・`ai_private` スキーマとDBユーザーを作ったため。バックアップは `public`・`auth`・`storage`・`pc_ops`・`extensions` 以外のスキーマがあると止まる。試作は断念し、12-10にスキーマとユーザーを削除して復旧した。本番DBに別のスキーマを作らない。
- 2026-12-13 00:35、本番が約1分止まり、続けて定期処理とバックアップも止まった。計測用に `tuat-local-usage.service`/`.timer` を `/etc/systemd/system` に足していたため。アプリの起動前の検査（`ops/local-minimal/runtime.py` の `host_gate`）は、許可リストにない `tuat-*.service` が1つでもあると `unknown-host-unit` で起動を拒む。そのため本番反映の新しい版も、元の版への切り戻しも起動しなかった。バックアップの検査（`backup.py` の `host_inventory`）も同じ理由で止まる。**`tuat-` で始まるsystemdユニットを新しく作らない。** 直し方: ユニットを外して `daemon-reload` → `systemctl start tuat-local-app` → 定期処理を起動して20秒待つ → タイマーを起動。手で戻すときに定期処理とタイマーを続けて起動すると、すぐ走るバックアップと重なる。そうなるとバックアップは `Previous writer states not restored` で止まり、次の実行は `Prior interrupted capture requires exact-state operator recovery` で止まる。このときは、`backup/capture-state.json` の `changed` が空（`captureMode` が `online` なら何も凍結していない）で、アプリ・定期処理・DB系コンテナがすべて動いて凍結もないことを確かめる。確かめたら、その `capture-state.json` と、失敗した実行のたびに残る `periodic-attempt.json` を `private/reviewed-backup-attempt-<日付>-<attemptId>/` へ移してから（消さない）、バックアップを1回走らせる。00:41に `Result=success` で戻った。
- 暗号化領域が開いているかは、作業用のシェルではなくsystemd側（`nsenter -t 1 -m`）で確かめる。

**やってはいけないこと**
- WSLの全停止（`wsl --shutdown`）、Nodeの全終了、Docker volumeの削除を、試しにやらない。
- `D:\TUAT_TF\node_modules` を消さない。
- 新しいDBや別のストレージを作って「直す」ことをしない。

PCが壊れて別のPCへ移すときの手順は [ops/handoff/README.md](ops/handoff/README.md)。

## 4. 鍵とアカウント

詳しい一覧は [ops/handoff/KEYS-MAP.md](ops/handoff/KEYS-MAP.md)（値は書いていない）。要点:

- **バックアップの鍵**がいちばん大事。これがあればDriveのバックアップから、データもほかの鍵もすべて戻せる。ないと何も戻せない。PCの中のほか、管理者個人のパスワードマネージャー（iPhoneの「パスワード」）に控えがある。部活側にはまだない。Driveのバックアップと同じ場所（Driveのファイル）には置かない。
- アプリが使うそのほかの鍵（ログイン、DB、Cloudflare接続、Drive送信など）はPCの中にあり、バックアップにも含まれている。人が控える必要はない。
- サービスの管理は部活アカウントで行う: 部活Google（Drive・Google Cloud・GAS）、GitHub `tuat-tf`、Cloudflare。後任へはこれらのログイン手段とバックアップの鍵を渡す。
- 秘密の値はGit・チャット・ログに出さない。

**`D:\TUAT_TF\.contingency\` を消さない。** 移行作業中の秘密・個人データの平文コピーは2026-11-09に削除し、残っているのはWindowsの起動に使うフォルダ（`pc-auth-source-private-20261012\linux-storage-20261013\`）だけ。起動タスクがここを使っており、消すと再起動後に本番が起動しない。詳しくは鍵の地図の4章。

## 5. 開発

1. Node.js 22.12 以上を使う（このPCの開発用は mise の 22.14。本番は WSL 内の 24.19 で、開発用とは別）。
2. `npm ci`
3. `.env.example` を見て `.env.local` を用意する（本番の値を入れない）。
4. `npm run dev` → http://localhost:3000

| コマンド | 用途 |
|---|---|
| `npm run check:environment` | Node・依存の版がロックファイルと合っているか |
| `npx tsc --noEmit` | 型検査 |
| `npx eslint <変更ファイル>` | lint |
| `npx vitest run` | テスト |
| `npm run test:ops` | 運用スクリプトのテスト（Windowsで動く分） |
| `npm run build` | ビルド |

- DBの変更は `supabase/migrations/` に新しい時刻のファイルとして追加する。本番へは自動では入らないので、反映の前に手で適用する。上の「DBの中身を見る」と同じ `docker ... exec -i tuat-local-db psql ...` に `-v ON_ERROR_STOP=1` を足し、migration のファイルを流し込む。
  1. 変わる表を退避する（`CREATE TABLE backup_<表>_<日付> AS SELECT * FROM <表>;` など）。
  2. dryRun: `BEGIN;` ＋ migration ＋ 確認用の `SELECT` ＋ `ROLLBACK;` を流して、差分が想定どおりか見る。
  3. 本適用: migration のファイルだけを流す。そのあとアプリを反映する。
- AIに頼むときは、1つの依頼が公開まで済んだら新しい会話で次を始める。長い会話は1手ごとに全文を読み直すので、同じ作業でも何倍もトークンを使う（2026-11時点で消費の大半がこれだった）。
- 権限は複数ロール方式（`roles`・`profile_roles`）。画面は `permissionsOf`、DBはRLSで守る。詳しくは [docs/PERMISSIONS.md](docs/PERMISSIONS.md)。
- 画面の作りと文言は [docs/UI-UNIFICATION.md](docs/UI-UNIFICATION.md)・[docs/WORDING-GUIDELINES.md](docs/WORDING-GUIDELINES.md)。
- 練習記録とスプレッドシートの同期の設計は [docs/SHEETS-SYNC-PLAN.md](docs/SHEETS-SYNC-PLAN.md)。

## 6. 資料の場所

| 場所 | 中身 |
|---|---|
| この README | 構成・運用・止まったとき・鍵 |
| [AGENTS.md](AGENTS.md) | AIへの作業規則 |
| `docs/` | 画面・文言・権限・同期の仕様 |
| [ops/handoff/](ops/handoff/README.md) | 別PCへの復旧手順、鍵の地図 |
| [ops/README.md](ops/README.md) と各フォルダのREADME | 運用スクリプトの説明 |

2026-11-08までの作業記録・計画書（約180本）は削除した。必要なら Git の履歴から取り出せる（例: `git log --all -- docs/` で探し、`git show <commit>:<path>` で読む）。

## 7. 未確認のこと

- 別のPCへの全体の復旧は、まだ試していない（バックアップの読み戻しと別DBへの復元は毎日確認している）。
- `TUAT_TF_NEXT_PAUSED`（D:ドライブ）は休止中の新アプリ。指示があるまで再開しない。
- `ops/` の旧構成のファイル（旧Windowsバックエンド、旧クラウドとの同期、移行のときの確認用）は2026-11-16に削除した。残した現役のコードの中には、旧構成の名残がまだある。どれも本番では通らない分岐か、旧構成が混ざっていないことを確かめる検査で、外すには本番と別の Linux（Node 24）での試験が要るので手を付けていない。
  - `ops/local-minimal/runtime.py`・`ops/pc-host/release.mjs`: 旧構成の設定（`NEXT_PUBLIC_CLOUD_AUTH*`・`PC_TRIAL*`・`R2_*` など）が混ざっていないことの検査。本番の設定に `R2_READ_ENABLED=false`・`R2_WRITE_ENABLED=false` が必要なのもこのため。アプリ側はもうこれらを読まない。
  - `ops/local-minimal/backup.py`: アプリを一時停止して採取する古い方式と、移行のときの試験機が動いていないことの検査。
  - `ops/pc-backup/adapters.mjs`・`files.mjs`、`ops/pc-jobs/run.mjs` の `dedicated`、`ops/pc-host/runner-lock.mjs` の Windows 用の分岐: 旧方式の部品。
- `@aws-sdk/client-s3` と `@smithy/node-http-handler` は、`ops/local-minimal`（Drive への保存）と `ops/pc-backup/adapters.mjs` が読み込んでいるので消していない。
- `npm audit` に `minimatch`（`eslint-config-next` 経由、開発用のみ）の指摘が残っている。直すには破壊的な更新（`npm audit fix --force`）が要るので見送った。このPCの npm 10 では `npm audit fix` が内部エラーで落ちる。`npx npm@11 audit fix` なら動く。
