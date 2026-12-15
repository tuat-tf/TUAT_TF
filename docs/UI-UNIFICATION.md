# 画面の作り方（UIの統一ルール）

画面と操作をそろえるための、いまのルール。文言は [WORDING-GUIDELINES.md](WORDING-GUIDELINES.md)。

- ここには「いまどうなっているか」と「どう作るか」だけを書く。やることの一覧・作業の記録は置かない（記録はcommitメッセージ）。
- ルールを変えたら、この文書を書き換える。古い記述を残さない。

## 1. 見た目の基本（ガラスUI）

- 全員が同じガラスUIを使う。初回表示・読み込み中・一般部員プレビューも同じ寸法と見た目にする。通常版へ戻す設定はない。
- **ガラスにするもの**: 画面上部の見出し帯（`[data-glass-header]`）、下部タブ、作成ボタン（FAB）、メニュー（`GlassMenu`）、丸い操作ボタン（`data-glass-control`）、切り替え（`SegmentedControl`）。
- **ガラスにしないもの**: 本文・一覧の行・カード・入力フォーム。読みやすい白い面と細い線で作る。行ごとにぼかし（backdrop-filter）を足さない。ぼかしを使うのは浮いて重なるもの（見出し帯・タブ・メニュー・シート）だけ。
- いいね・コメントなどの反応は本文の一部として控えめに置き、ガラスの面で囲まない。
- ガラスの見た目は `src/components/layout/glass/`（`new-ui.css`・`system-glass.css`・`glass-nav.css`）と `src/app/globals.css` で決める。画面ごとに独自のガラスや押下処理を書かない。

## 2. スマホとPC

- スマホ幅（`md` 未満）: 下部のガラスタブ（`BottomNav`）を全ロールで使う。作成はFABから。
- タブレット・PC幅（`md` 以上）: 左の縦ナビ（`DesktopNav`）に替わり、下部タブは出さない。本文は中央の枠に収める。
- 下部タブの上に置くもの（本文の下余白・作成ボタン・返信欄・更新のお知らせ）は `--app-bottom-clear` から位置を決める。タブの高さを個別に書かない。
- タップできる領域は最低44px。
- 確認はスマホ・タブレット・PCの幅で行う。動きを減らす設定（`prefers-reduced-motion`）ではトランジションを切る（`globals.css` で対応済み）。

## 3. 開き方: 選ぶ＝シート／書く＝全画面

- **書く**（練習記録・つぶやき・予定・お知らせ・大会結果・会場・目標・メニュー・ノートの記事など）: 全画面のフォーム `FormModal`（`form-modal.tsx`）。主ボタンは `FormModalFooter` に置く。入力途中で閉じるときは `FormDraftGuard`・`UnsavedChangesDialog` で確認する。
- **選ぶ**（対象・絞り込み・一覧の表示など軽い操作）: 下から出るシート `Sheet`（`sheet.tsx`）。
- 例外: 遅刻の連絡は1タップの `Button`、任意の一行理由だけをシートで編集する（気軽に連絡できるように）。
- **編集・削除**: 対象の右上などの「…」（`ActionMenu`）から開く。メニューは操作元に開く `GlassMenu`。「編集」で全画面フォームを開き、「削除」は `ConfirmDialog` で確認してから実行する。破壊的な操作には必ず確認を挟む。
- ノートの共有・管理の操作は1つの「…」にまとめる。

## 4. 共通部品（`src/components/ui`）

新しい画面は必ずここの部品で作る。足りないときは部品の側を直し、画面ごとに似た部品を作らない。

| 部品 | 使う場面 |
|---|---|
| `Button` | ボタン。種類は `primary`（主な操作）・`secondary`・`ghost`・`outline`・`danger`（削除など）。大きさは `sm`・`md`・`lg`・`icon` |
| `FormModal` / `FormModalFooter` | 全画面の入力フォーム |
| `Sheet` / `SheetContent` | 選ぶ操作のシート |
| `ConfirmDialog` | 削除などの確認 |
| `ActionMenu` / `GlassMenu` | 「…」メニュー、作成メニュー |
| `EmptyState` | 空の表示、検索結果なし |
| `RefreshStatus` | 取得・更新の失敗と再試行（5章） |
| `SegmentedControl` | 2〜4個の切り替え（ブロックなど） |
| `Toggle` | オン・オフの設定 |
| `Select` | 選択欄 |
| `Input` / `Textarea` / `Card` / `Badge` | 入力欄・面・目印 |
| `Disclosure` | ▾で開閉する折りたたみ |
| `KeyValue` | 「ラベル: 値」の表示 |
| `Skeleton`・`page-skeletons.tsx` | 読み込み中の仮表示 |
| `NavigationList` / `NavigationLink` | 設定・管理の項目一覧 |
| `useToast`（`toast.tsx`） | 自動で消える短い通知 |

- 入力欄の余白・角丸・高さは `Input`・`Textarea`・`Card` に合わせる。日付・時刻は `type="date"`・`type="time"` をそのまま使う（iOSのはみ出しは `globals.css` で対策済み）。

## 5. 状態の見せ方と文言

画面の状態ごとに、次の見せ方と文言にそろえる。文言の細かい型は [WORDING-GUIDELINES.md](WORDING-GUIDELINES.md)。

| 状態 | 見せ方 | 文言の例 |
|---|---|---|
| 読み込み中 | 最初の表示は実際の配置に合う `Skeleton`。画面を開いたあとにまだ何も表示できていない取得は `RefreshStatus` | 「〜を更新中…」 |
| 空（まだない） | `EmptyState` | 「まだ投稿はありません」 |
| 検索・絞り込みの結果なし | `EmptyState` | 「条件に合う投稿はありません」＋「条件を変えてみてください。」 |
| 取得の失敗 | `RefreshStatus`。0件・未登録として表示しない。前回の内容があればそれを残す | 「〜を取得できませんでした。もう一度お試しください。」＋「再試行」。前回の内容があるときは「〜を更新できませんでした。前回の内容を表示しています。」 |
| 保存中 | 主ボタンを押せなくし、スピナーと「{動詞}中…」 | 「保存中…」「投稿中…」 |
| 保存できた | 画面が切り替わる・閉じることで伝える。通常の自動保存には成功の表示を足さない。必要なときだけ短いトースト | 「保存しました」 |
| 保存の失敗 | 入力を残し、フォーム内にエラー | 「保存できませんでした。もう一度お試しください」 |
| 結果が分からない | 入力を残す。**自動で送り直さない**。確かめ方を案内する | 「保存できたか確認できませんでした。保存結果を確認してください」 |
| ほかの人の変更と重なった | 上書きせず、読み直しを案内する | 「設定が変更されています。再読み込みしてください」 |
| 権限がない | 操作の入口を出さない。APIが拒否したときは短く伝える | 「権限がありません」 |

- 二重送信を防ぐ。保存中は押せなくする。
- 重要な更新・削除は対象の件数を確かめる（権限で拒否されると0件で成功に見える）。結果は `safeUpdateMessage`（`src/lib/safe-update.ts`）でそろえる。

## 6. 一覧とタイムライン

- タイムラインには「カード表示」と「一覧表示」の両方がある。切り替えは `useFeedDisplay`（`src/hooks/use-feed-display.ts`）、一覧の行は `CompactFeedRow`。一覧の行は1件ずつ開ける。どちらも残す。
- カードの本文は `ExpandableSection` で高さに上限を付け、収まらないときだけ「続きを読む」を出す（練習記録の詳細は150px、つぶやきは140px）。
- 新着の位置は `NewPostMarkers`（「新着の投稿 N件」「以前の投稿」）。
- ブロック（全体・中長距離・短距離）の絞り込みは常に見える `SegmentedControl`。
- 学年の絞り込みは人を選ぶ場面とメンバー一覧だけで使う（`src/components/features/GradeFilter.tsx`）。在籍者がいる学年だけを出す。タイムラインには学年の絞り込みはない。
- メンバー一覧・ロール管理は学年の見出し（B1・B2…M1…）で区切り、名前で検索できる。

## 7. 動きと大きさ

### 表示がガクつかないようにする

選んだ状態や数で要素の幅・高さが変わらないようにする。

1. 数字は `tabular-nums`。
2. 切り替わる文言は最長の分を `min-width` で確保する。
3. 0件でも要素を消さず、場所を残す（`display:none` にしない）。
4. 状態の違いは色で表し、幅を変えない。
5. 適用中の絞り込みは固定幅のチップで出す。

### 押したときの見え方

| 対象 | 付けるもの |
|---|---|
| 面（カード・一覧の行・リンク行） | `active:bg-bg` で背景を変える |
| アイコンだけ・文字だけのボタン | `pressable`（`globals.css`） |

- `active:opacity-*` と拡大縮小（`active:scale-*`）は使わない。押した濃さを変えたいときは `globals.css` の `pressable` だけを直す。

### 大きさの段階

値は `src/app/globals.css` の `@theme` と `:root` にある。段階にない値を画面に直接書かない。

| 対象 | 段階 | 書き方 |
|---|---|---|
| 文字サイズ | 11 / 13 / 15 / 17 / 22px | `text-2xs` / `text-xs` / `text-sm` / `text-base` / `text-xl`。`.text-micro`(11)・`.text-caption`(13)・`.text-body`(15)・`.text-headline`(15太字)・`.text-title`(17)・`.text-large-title`(22) も同じ段階 |
| 角丸 | 4 / 12 / 16 / 22 / 28px / 丸 | `rounded`(バッジ・目印) / `rounded-xl`(入力・小さな部品) / `rounded-card`(カード) / `rounded-panel`(パネル) / `rounded-sheet`(シート・メニュー・ダイアログ) / `rounded-full` |
| 影 | 面 / 浮いた部品 / 重なる面 | `shadow-sm` / `shadow-lg` / `shadow-xl`。PC幅の外枠だけ `shadow-frame` |

- Tailwind標準の `text-xs`・`text-sm`・`text-base`・`text-xl` は、このアプリでは上の値に置き換えてある（標準の12/14/16/20pxではない）。行の高さは付かないので、詰めたいときは `leading-*` を書く。
- `text-[13px]`・`rounded-lg`・`rounded-[10px]` のような段階外の値は使わない。例外は、グラフの目盛りの `text-[9px]` とログイン画面のロゴだけ。
- 入れ子の角丸は `calc(外側 - 余白)` で書く（例: メニュー項目は `calc(var(--radius-sheet) - 7px)`）。
- 補足文の色は `text-muted`。`muted2`・`faint` は同じ値の別名なので、新しく書かない。
- 見出し帯の見た目は `[data-glass-header]` のCSSだけで決める。`<header data-glass-header>` に同じクラスを書き足さない。

## 8. データの取り方と表示の速さ

- 初期データは Server Component と `@/lib/queries`（`src/lib/queries/` のドメイン別ファイル）で取る。画面に直接 Supabase の問い合わせを書かない。操作のあとの追加取得は Client Component から。
- 互いに依存しない取得は `Promise.all` で並べる。自分のIDだけで引ける問い合わせは、プロフィールの取得を待たない（`getCurrentUserId()` は検証済みのクレームからIDを返す。`src/lib/supabase/auth.ts`）。新しい画面では「最初の表示までに直列で何回DBへ行くか」を数え、2回を超えるなら見直す。
- `experimental.staleTimes` と `cacheComponents` は使わない（iPhoneのホーム画面アプリが固まった。`next.config.ts` のコメント）。
- 動的なルートには `loading.tsx` を置く。下タブ・管理メニューなど主な遷移のリンクは先読みを切らない。一覧の中の大量のリンクは `prefetch={false}` でよい。
- 仮表示（スケルトン）は本文の実際の配置に合わせ、ルートの `loading.tsx` と本文の `Suspense` で同じものを使う。画面の項目・順序・余白を変えたら、スケルトンも同じ変更で直す。
- ホームは本文を1つの `Suspense` でまとめて出す（欄ごとに出たり消えたりして下のカードが動かないように）。
- 保存・編集・削除が成功したら `router.refresh()` を既定にする。いいね・展開状態など、その画面だけで完結する軽い変化はローカルの state で即座に変える。利用者の操作以外（セッション維持など）では `router.refresh()` しない。`SessionKeepAlive` は `SIGNED_OUT` のときだけ refresh する。
- お知らせの未読数（`NotificationBell`）は、表示中に120秒ごとに取得し、画面へ戻ったときにも確かめる（本番PCの構成ではRealtimeを使わない）。
- 新しい版の検知（`VersionWatcher` → 更新のお知らせ）を全体で使う。

## 9. 権限

画面の出し分けは `permissionsOf(profile.roles)`、DBは RLS。両方で守り、画面だけで権限を広げない。詳しくは [PERMISSIONS.md](PERMISSIONS.md)。
