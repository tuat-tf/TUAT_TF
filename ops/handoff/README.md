# 別のPCへの復旧（引き継ぎ）

本番PCが壊れた・使えなくなったときに、別のPCへ本番を戻すための資料。日常の運用と止まったときの直し方は [README](../../README.md)、鍵の所在は [鍵の地図](KEYS-MAP.md)、資材の項目の一覧は [SETTINGS](SETTINGS.md)。

**別のPCへの全体の復旧は、まだ一度も試していない。** この文書の手順は、毎日のバックアップの復元確認と、2026-10-22の復旧支援パックの照合までで確かめた範囲に基づく。本番を起動する自動スクリプトはない。

秘密の値をこのフォルダ・Git・チャットに置かない。

## 1. 残しておくもの

| もの | どこにあるか | 中身・注意 |
|---|---|---|
| 毎日のバックアップ | 部活Google Driveの非公開フォルダ「TUAT TF 暗号化バックアップ」 | DB全体・ロールと権限・画像・定期処理の履歴・DB Vaultの鍵。毎日1回、Drive の96世代と30日分は1日1つを残す。成功の確かめ方は README の「バックアップが動いているか確かめる」 |
| 復旧支援パック | 同じDriveのフォルダ | 設定と鍵の一式。2026-10-22に作った固定の一式（版 `d4cfda5`）で、それ以後の設定の変更は入っていない（3章） |
| バックアップの鍵（32byte） | 本番PCの暗号化領域と、管理者個人のパスワードマネージャー（iPhoneの「パスワード」） | 上の2つを開くのに要る。これがないと何も戻せない。作り直すと既存のバックアップが開けなくなる。Driveには置かない。部活側の控えはまだない |
| ソースコード | GitHub `tuat-tf/TUAT_TF` | 本番の版は `/api/version` のSHA。毎日のバックアップにはコードは入らない |
| サービスの管理アカウント | 部活Google（Drive・Google Cloud・GAS）、GitHub `tuat-tf`、Cloudflare | ログイン手段と2段階認証の復旧手段を後任へ渡す方法は、まだ決めていない（[鍵の地図](KEYS-MAP.md)の5章） |

- 毎日のバックアップに入らないもの: ログインの署名鍵（Auth/JWKS）、DB API の鍵、Cloudflare Tunnel の接続資格、Drive送信のOAuth、アプリの環境変数（`application.env`）、GASの共有鍵など。これらは復旧支援パックにだけある。
- 本番PCの起動用フォルダ（`D:\TUAT_TF\.contingency\pc-auth-source-private-20261012\linux-storage-20261013\`）は、このPCの機械固有の保護（DPAPI）を使っているので、別のPCでは使えない。新しいPCでは解錠の設定を作り直す。

## 2. 足りない資材を調べる（診断）

`inventory.example.json` をGitの外の非公開の場所へ写し、実際の資材の絶対パスを書く。秘密の値をJSONに貼らない。分からない項目は `null` のままにする。`sourceId`・`releaseSha`・許容する経過時間は、実際の対象に合わせる（例の24時間は診断の目安で、アプリの書き込み期限ではない）。

```text
node ops/handoff/check.mjs --inventory <非公開のinventory.jsonの絶対パス>
```

- Node 24（本番と同じ 24.19）で走らせる。Linux の資材は Linux 上で調べる（Windows から Linux のパスへは自動でつながない）。
- 診断はネットワーク・復号・起動・設定の変更をしない。出力は項目名と状態だけで、秘密の値や保存先は出さない。
- 終了コード: 0＝一覧上の資材と手動確認の記録がそろった、1＝不足・不一致・未確認がある、2＝入力が不正。`inventoryComplete` は中身の正しさを保証しない。`restoreVerified` と `cutoverReady` は常に false。

| 状態 | 意味 |
| --- | --- |
| missing / missing-or-invalid | 指定がない、または形式が不正 |
| missing-unreadable-or-unsafe | 読めない、空、リンク、通常のファイルでない |
| present-content-unverified | ファイルがあることだけ確かめた。中身・権限・鍵は別に確かめる |
| matched | 指定した形式・対応が一致した |
| mismatched / invalid-or-mismatched | ハッシュ・取得元・時刻などが一致しない |
| stale | 許容する経過時間を超えた |
| manual-review-needed | 所有権・鍵の別保管・外部の結果などの確認がまだ |
| operator-record-present-unverified | 確認の記録があることだけ確かめた |

- 形式2は `backupStorage: google-drive` と `backupStorageAdministration` を使う（`r2` も読めるが、旧R2は削除済みで使わない）。旧形式1の `r2Administration` は Drive の確認の代わりにしない。
- 受領証・inventory は64KiBまで、snapshotのハッシュ照合は256MiBまで。秘密の設定の中身は読まない。

## 3. 復元の順序

1. 部活Driveから、最新の検証済みのバックアップ（snapshot）とその取得の記録、復旧支援パックの6部（`core`・`release`・`node`・`image-db`・`image-auth`・`image-rest`）を取り出す。元のPCを使わずに取れる経路を使う。
2. 別に保管したバックアップの鍵を非公開の場所へ用意し、Node 24 と `ops/local-minimal/backup-codec.mjs` で復号する（形式 `TUATPC01`、AES-256-GCM）。出力先は本人だけが読めるディレクトリにし、既存のファイルへ上書きしない。
3. `python3 -I -B ops/handoff/verify-support.py <復号した部品.tar.gz>` で、manifest と全ファイルのハッシュ・大きさ・所有者・権限・リンクの範囲を確かめる。イメージの部品は OCI blob と固定の digest も照合する。読み取りだけで、展開・起動はしない。
4. 新しいPCに、暗号化領域・専用の Docker・UID/GID・Node（`/opt/node-v24.19.0-linux-x64`）・固定のイメージを作る。旧PCの LUKS の UUID や Windows の DPAPI はそのまま使わず、新しいPCで設定と封印を作り直す。
5. ネットワークを切った一時DBで `backup.py` の復元確認を行い、全表・ログインのUUID・RLS・画像・定期処理の履歴を照合する。古いロックを生きた処理として戻さない。結果不明の送信（スプレッドシート・通知）を送り直さない。
6. `core/source-inputs.json` に従ってサービスの設定を戻す。`offsite.env` から外してある `PC_BACKUP_ENCRYPTION_KEY` だけを別保管の鍵から作り直し、元の指紋と照合する。ログイン・署名の鍵は作り直さない（作り直すと全員のログインが切れる）。コードは Git の検証済みの版を使い、DB の migration と合うことを確かめる。パックは2026-10-22時点のもので、その後の変更（例: 2026-11-16に削除した旧構成のコード、毎日のオンライン採取）は Git の現在の版に合わせる。パックにある旧方式（15分ごとの採取・35分の鮮度で書き込みを止める判定）を戻さない。
7. 本番と別のURL・別のセッション・別のDBで、ログイン・閲覧・保存・画像・連携を確かめる。試している間は、スプレッドシートへの書き込み（`SHEET_SYNC_ENABLED`）と通知の配信を有効にしない。
8. 元の本番の書き込みを止め、最後のバックアップとの差分・定期処理の結果不明・切り替え先を確かめてから、本番を1つに切り替える（Cloudflare Tunnel の向き先を新しいPCへ）。新しいPCで最初のバックアップの成功と公開URLを確かめてから、元の側を片付ける。

## 4. 復元のあとに確かめること

- `/api/version` が、戻した版のSHAを返す。
- `systemctl list-units --all 'tuat-local*'` で、アプリ・定期処理・Tunnel・専用Dockerが動いている。許可リストにない `tuat-*` ユニットがない。
- 管理者と一般部員でログインでき、タイムライン・予定・ノート・画像が見える。保存した内容が残る。
- ロールと権限が元のとおり（例: 管理者のロール、部活Gmailがアプリに登録されていないこと）。
- 定期処理の `journal.json` に結果不明の回が残っていないか。残っていれば送り直さず、相手側（シート・通知）を確かめる。
- スプレッドシート連携の状態（管理 → スプレッドシート連携）。
- 新しいPCで最初のバックアップが `Result=success` になり、Drive へ保存されている。
- 復旧支援パックを、新しいPCの設定で作り直すか決める。

## 5. 未確認のこと

- 別のPCへの全体の復旧（1回も試していない）。
- WSL 以外（クラウドのLinuxなど）での復元。
- 後任へのバックアップの鍵と管理アカウントの渡し方。
- 2026-10-22より後に変えた設定が、復旧支援パックなしで戻せるか。

## 6. 関係するコード

- `ops/local-minimal/backup.py`・[BACKUP.md](../local-minimal/BACKUP.md): DB・画像・定期処理の採取と、隔離した復元確認。
- `ops/local-minimal/backup-codec.mjs`: 暗号の形式。復号は GCM の検証が通ってから出力を確定する。
- `ops/local-minimal/drive-storage.mjs`・`offsite.mjs`: 部活Driveへの保存・全体の読み戻し・世代の整理。
- `ops/local-minimal/runtime.py`・`pc/bootstrap.py`: 起動時の配置・秘密・サービス・版の保護。
- `ops/handoff/check.mjs`・`verify-support.py`: 上の診断と部品の照合。
- `ops/handoff/show-backup-key.ps1`: バックアップの鍵の控えを作るとき、本人が画面に表示する（[鍵の地図](KEYS-MAP.md)の5章）。

## 7. 経緯

- 2026-10: GitHub・Cloudflareの公開入口とTunnel・Google Cloud/GAS・暗号化バックアップの保存先を、個人から部活のアカウントへ移した。旧個人のGitHubの書き込み権限、旧Cloudflareの専用Tunnel・中継Workerの秘密・R2の接続は外した。部活Gmailはサービス管理専用で、アプリには登録しない（誤って作った管理ロールとログイン許可は取り消した）。
- 2026-10-22: 復旧支援パック（版 `d4cfda5`、6部・合計839,276,873 bytes）を部活Driveへ保存し、全体の読み戻し・AES-GCMの認証・全ファイルとOCI blobの照合を確かめた。Driveから取った `core`・`release` で、ネットワークを切った一時DBへ復元し、113表・70画像・Vault・Drive保存の設定の作り直しが一致した。固定snapshotの検証時刻は2026-10-22T07:22:26.430990+00:00、SHA256は91f3823f3d209853c58b0c78d517acd08b26d81377546f7a9c6070554e9a6d9b。これはいまのPCのDocker・Nodeを使った試験で、別のPCでの復旧や鍵の受け渡しを確かめたものではない。それより古いパック（`92e8b09`・`465b57a`）は履歴として残してある。
- 2026-11-11: 旧クラウドSupabase・旧R2を削除した。旧R2にあった復旧パック `20d29a1e` と、それを開く「iPhoneのマスター鍵」は使い道がなくなった。
