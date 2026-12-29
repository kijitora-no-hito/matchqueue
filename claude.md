# 配信対戦管理ツール（仮称 MatchQueue）

YouTube でのゲーム配信中に行う「視聴者参加型ルームマッチ」の進行管理ツール。
視聴者がチャットで参加表明 → 待機列・対戦カードを自動管理 → 次の対戦を UI / OBS オーバーレイ / YouTube チャットに告知する。

## 現在のフェーズ

**MVP 実装済み（v0.1.0）。実配信での YouTube 連携は未検証。**

- 2026-09-23 検討開始。検討資料とイメージ画面（`mockups/`）を作成 → オーナー了承
- 2026-09-23 ゲーム内ID は参加時に必須と決定
- 2026-09-23 Electron で MVP を実装（手動進行・チャットコマンド・告知投稿・OBS オーバーレイ・履歴/CSV）
- 2026-09-23 1対1 が基本、2対2 のゲームもある → 試合を2チーム制に変更（`settings.teamSize` 1/2）
  - 2対2 のチームは列の順に自動で組む（1・2番 vs 3・4番）。勝ち抜き/ローテーションどちらも可
  - 配信者も参加することがある → `settings.hostPlay`：参加しない / 毎試合出る / 列に並ぶ / 勝ち抜きの王者役
    （旧「配信者チャレンジ」= ローテーション + 毎試合出る。旧データは自動移行）
  - 配信中に進行画面の上部から人数・進め方・配信者の参加を切り替えられる
- 2026-09-23 協力プレイ型ゲーム（エルデンリング・ダークソウル・地球防衛軍）に対応（`settings.format: 'coop'`）
  - 配信者＋ゲスト最大2〜3人（パーティー 3 or 4 人。ゲームのプリセットで既定人数と言葉が変わる）
  - 1プレイの終わり：ボス撃破/クリア、または配信者死亡で全滅 → ゲストは交代（`coop.stayPlays` で連続参加数を変更可）
  - ゲストの死亡：その人だけ抜けて列の最後尾へ。空き枠は既定で次のプレイまで空ける（`coop.refill`、「今すぐ補充」ボタンあり）
  - ボス名/ミッション名を任意入力でき、告知・履歴・オーバーレイに出る

- 2026-09-24 GitHub に公開：https://github.com/kijitora-no-hito/matchqueue（Public / MIT）。v0.1.0 を Releases に掲載
  - YouTube 連携（Google Cloud 必須）は任意の上級者向けとして公開。次は Google Cloud なしでチャットを読む方法を追加予定
    （候補：非公式のチャット読み取り / わんコメ連携。どちらも投稿は不可なので告知はオーバーレイで行う想定）

- 2026-09-24 わんコメ連携を実装（Google Cloud なしでチャットを読める）
  - わんコメの WebSocket API は非公開化、HTTP API にはコメント取得がないため、**わんコメのプラグイン**方式にした
  - `src/onecomme/plugin.js`（テンプレート）を `%APPDATA%\onecomme\plugins\matchqueue\plugin.js` にポートとトークンを埋めて配置
  - プラグインは `subscribe('comments', {comments})` で新着コメントを受け、`POST /onecomme/comments`（`X-MatchQueue-Token` 必須）で転送。30秒ごとに `/onecomme/hello`
  - 投稿はできないので、受付などの返信はオーバーレイにお知らせ表示（`settings.overlay.notices`、SSE の `event: notice`）
  - 2026-09-24 オーナー環境（わんコメ 9.1.2）で連携成功を確認。わんコメ 4.x には plugin 機能がない（データは `%APPDATA%\live-comment-viewer`）
  - わんコメ 9.x ではプラグインの有効化は「プラグイン」画面（「連携」画面とは別）で行う
- 2026-09-24 チャット投稿候補（`src/main/candidates.js`）：YouTube API で投稿できない時は告知・返信を候補に並べ、配信者がコピーして手で貼る。
  貼った文面がチャットに流れてきたら（空白・全角半角を無視して一致）候補から自動で消す。進行画面の右列（ライブチャットの上）に表示
  - 新しい候補が出たら通知音（Web Audio で生成、`settings.sound.candidate` / `volume`）。`npm run smoke` は `window.chimeCount` で鳴ったことを確認
- 2026-09-24 公開リポジトリから `mockups/` を削除
- 2026-09-24 v0.2.0 を Releases に掲載（わんコメ連携・チャット投稿候補・通知音）。オーナー環境で動作確認済み
- 2026-09-24 v0.2.1 を Releases に掲載（使い方ガイド、ボス名変更時の告知候補作り直し）
  - README のダウンロードボタンは GitHub が `height` を無効化する（`height:auto` を付ける）ため `width` で大きさを指定する
- 2026-09-25 v0.2.2 を Releases に掲載（配信者も含めた均等ローテーションをガイドに追記、「列に並ぶ」の説明改善、初回起動時の配信者の列入り修正）
  - 視聴者から「自分も含めた均等ローテーションはできないのか」と質問 → ローテーション＋配信者「列に並ぶ」で可能。ガイドに書いていなかったのが原因
- 2026-09-27 配信オーバーレイのレイアウト調整（位置・大きさ・色・透明度・フォント）。方式はオーナー希望で「アプリのプレビューでドラッグ」
  - 設定は `settings.overlay.layout`（要素ごとの基準点 x,y と scale）と `settings.overlay.style`。基準点は overlay.html の `ANCHORS`
  - プレビューは `/overlay?edit=1`（編集モード）。iframe 内のドラッグ・ホイールを `postMessage` でアプリに送り `updateSettings` で保存 → SSE で反映
  - 値の検証は `Engine._sanitizeOverlay()`（範囲・色コード・フォント名の記号除去）
  - オーナー未確認のまま **v0.3.0-beta.1 を GitHub の Pre-release** として公開（オーナー指示）。README のボタンは安定版（latest = v0.2.2）のまま
  - β版の Release には固定名 `MatchQueue-Setup.exe` を**付けない**（付けても latest ではないので無害だが紛らわしい）。正式版 v0.3.0 を出す時に付ける
- 2026-09-27 配信終了予告モード（「あと N 試合／プレイで終了」）→ v0.3.0-beta.2 に含めて Pre-release
  - `data.endAt`（最後の番号。進行中の試合も 1 と数える）。`_pastEnd()` で超える試合・パーティーは組まない。予告時に受付を自動で締め切り、取り消しで元に戻す（`endPrevAccepting`）
  - `Engine.schedule()` で終わりまでの予定を予測（ローテーション・協力は確定的、勝ち抜きは「第n試合の勝者」表記、連勝上限や死亡交代は含まない）
  - 投稿の種類に `info`（お知らせ）を追加：告知より優先・まとめない。オーバーレイのお知らせにも出す
- 2026-09-28 オーナーが β2 を動作確認 → **v0.3.0 を正式版**として公開（レイアウト調整・配信終了予告）
  - **YouTube Data API 連携（Google Cloud・チャット自動投稿）は β・動作未確認** の扱い（オーナー指示）。README の機能一覧・表、docs/youtube-setup.md、アプリの設定画面・告知パネルに「β」を表示している。実配信で確認できたら外す
  - オーナーの D ドライブが空き容量ほぼ 0 になることがある。ビルドは `--config.directories.output=<C: の作業フォルダ>` で C に出力すると安全
- 2026-11-29 「新しい配信を始める」をヘッダーの目立つボタンに（旧：対戦履歴画面の奥）。ダイアログでゲーム名・配信タイトル・配信者の名前を入力
  - ゲーム名・タイトルは配信回ごとに `data.game` / `data.title`（アーカイブにも残る）。ヘッダーの 🎮 部分で途中変更（`setStreamInfo`）
  - 新しい配信ではゲーム名を引き継ぎ、タイトルは空に。使ったゲーム名は `settings.recentGames`（入力候補）
  - 配信者の名前は設定画面の先頭「配信者・この配信」にも移動（旧：対戦形式画面のルール欄）。テンプレート変数 `{game}` `{host}` を追加
- 2026-11-29 対戦の人数に 3対3・4対4・10対10・12対12（ボーダーブレイクモード）を追加（`TEAM_SIZES`）
  - 5人以上は進行画面を 1 人 1 行、オーバーレイを 2 列表示。告知文が 200 文字を超える時は「ほかN人」に縮める
  - 人数を変えた時、`maxQueue` が人数×3 未満なら自動で引き上げ
- 2026-12-20 先取制（10先など）を追加：`settings.firstTo`（1〜30、既定 1 = 1本勝負）
  - `current.games`（各試合の勝った側 0/1）に 1 本ずつ記録し、先取数に達したら対戦終了。履歴に `firstTo` / `score` / `games` を保存。取り消しは 1 本ずつ
  - 先取制の決着時は `tpl.seriesEnd` を `info` で投稿。勝敗・連勝は対戦（シリーズ）単位
  - 「試合結果のリストを残す」要望 → 進行画面の対戦カード下に「直前の結果」（スコア＋各試合の結果）を次の対戦中も表示。オーバーレイにもスコアと各試合を表示
- 2026-12-20 ゲーム候補の切り替え・ルーレット：`settings.games = { list, every, order }`（every = 何試合ごと、0 = 手動。order: order 順番 / random ルーレット）
  - 対戦（先取制は 1 シリーズ）・協力プレイが終わるたび `data.gameCount` を数え、規定数で切り替え（`_countGame()`）。切り替えは `info` 投稿（`tpl.gameSwitch` / `gameRoulette`）
  - ルーレットは `data.roulette = { id, list, pick }`。画面とオーバーレイは id が変わったら演出（起動直後の値では回さない）。履歴の各試合に `game` を記録
- 2026-12-20 先取制の特別ルール「次の試合を取った方に3000万ポイント！！」（オーナー要望の盛り上げ演出）：`settings.bonus = { enabled, auto, points, gap, text }`（既定 OFF）
  - ON なら点差 gap 以上のマッチポイントで自動発動（1 対戦 1 回、`current.bonusUsed`）。その 1 本は `current.pts[i] = points` 点として本当に加算（スコアは `score()` で重み付き合計）
  - 先取制で決着したら「勝者〇〇！！」テロップ（`data.lastWin` の id が変わったらオーバーレイ中央に 6 秒・進行画面に 4 秒。1本勝負では出さない）
  - オーバーレイ・進行画面にギラギラ文字（`publicState().bonusText`）。ポイントは万単位表示（`fmtPts`：30000000 → 3000万）
- 2026-12-26 オーバーレイ：結果が増えると下端基準の枠が伸びて対戦カードが上下動する → 先取制は最初から `firstTo*2-1` 本分の空き枠を出す
  - 「現在の対戦」の中の部分ごとの大きさ `settings.overlay.parts = { round, card, games, bonus }`（CSS の zoom。配置パネルで要素 = 現在の対戦の時にスライダー）
  - smoke は OBS と同じ非編集の `/overlay` を `offscreen: true` のウィンドウで撮る（`show:false` の通常ウィンドウは capturePage が古い画面のまま）
- 2026-12-26 起動時のセットアップ画面（オーナー要望：はじめるまでの導線を簡単に）。`settings.startupWizard`（既定 ON、画面のチェックで OFF）
  - 「現在の設定のまま続ける」/「新たに配信をセットアップする」→ ジャンル（対戦 / ソウル系 / 地球防衛軍）→ 対戦なら「途中参加型」/「指定したプレイヤー」→ 詳細 → 「配信レイアウトの設定をしますか？」（しない時は後で変更できる旨を表示）
  - ヘッダーの「新しい配信を始める」もこの画面（ジャンル選択から）。旧ダイアログは「配信情報の変更」だけに使う
  - `Engine.setupStream(cfg)`：新しい配信回にして形式を一括設定。途中の告知は止め、試合番号は 1 から。`data.entry = 'open' | 'fixed'`
  - 指定したプレイヤー（基本 2 人固定の 10先）＝ 1対1・ローテーション・受付締切。決着後は同じ 2 人で次の対戦。ID 任意。配信者が出る時は `hostPlay: 'queue'`。告知から「次は〜さん」を省く
  - 自動操作（smoke / guide-shots）中は起動時に出さない（`snapshot().automated`）
- 2026-12-26 ゲーム切り替えに「一巡は順番どおり、その後ルーレット」（`games.order: 'mixed'`）。`data.playedGames`（この配信で遊んだゲーム）で一巡を判定
  - ルーレットは決着テロップと重なる時、テロップが消えてから回す（オーバーレイ・進行画面とも）。テロップ・ルーレットはお知らせより手前
- 2026-12-26 使い方動画（`npm run video`）：ずんだもん解説（VOICEVOX:ずんだもん・立ち絵）＋ BGM（魔王魂「Shining Star」）。world_simulator の方式に合わせ、BGM は音量一定（ダッキングなし）、全体 -16 LUFS
  - BGM・立ち絵・VOICEVOX の場所は `video.local.json`（git 管理外。再配布不可の素材はリポジトリに置かない）。ずんだもん素材は非営利目的のみ
  - 対戦相手役は「きじしろ」さん（オーナーの実際の対戦相手）
- 2026-12-26 先取制の数え方 `games.count`：'game'（既定・1 本ごと、10先の途中でも切り替え）/ 'match'（1 対戦ごと）。履歴に 1 本ずつのゲーム `gameNames`
  - オーナーの使い方：きじしろさんとの 10先 の中で 3 本ずつ OMG → オラタン → スト6 → 以降ルーレット
- 2026-12-26 オーバーレイの版：server.js が overlay.html のハッシュを `__MQ_BUILD__` に埋め込み、SSE の `event: build` と違えばページが再読み込み（OBS で開きっぱなしの古いページ対策。部分ごとの大きさが反映されない報告の原因）
  - ルーレット中は決まったゲームを伏せる（お知らせは止まってから、対戦カードの帯は前のゲームのまま）
- 2026-12-26 使い方動画のゲーム映像：`video.local.json` の `gameVideos`（`sample/` のオーナー提供映像、git 管理外）を H.264 に変換して配信画面の背景に流す。映像がないゲームはダミーの描画
- 2026-12-26 指定したプレイヤーの先取制は決着したら次の対戦を自動で組まず一旦終了（オーナー指示）。進行画面の「同じ 2 人でもう一度」（`startNext`）で再開。決着した 1 本もゲーム切り替えの数に入れるが、切り替えは次の本で行う
- 2026-12-26 v0.4.0 を Releases に掲載（セットアップ画面・先取制・特別ルール・ゲーム切り替え・オーバーレイ自動再読み込み）。使い方動画を `MatchQueue-tutorial.mp4` として同じ Release に添付し、README からリンク（動画はリポジトリに入れない）
- 2026-12-29 先取数の選択肢に 11先 を追加（進行画面・対戦形式・セットアップ画面の計 4 か所）
- 2026-12-29 v0.4.1 を Releases に掲載（11先 の追加）。使い方動画は v0.4.0 の Release に置いたまま（README のリンクも v0.4.0 固定）
- `npm run smoke` のスクリーンショットが古い画面になることがある → 撮影前に `webContents.invalidate()`、`capturePage(undefined, { stayHidden: true })`

## 公開・リリース手順

- この環境では git / gh が PATH にないことがある：`C:\Program Files\Git\cmd`、`C:\Program Files\GitHub CLI`
- リリース：`package.json` の version を上げる → `npm run dist` → `gh release create vX.Y.Z` にインストーラを添付
  （添付ファイル名はスペースなしの `MatchQueue-Setup-X.Y.Z.exe` にする）
  - **同じインストーラを `MatchQueue-Setup.exe`（バージョンなし）でも必ず添付する**。README のダウンロードボタンは
    `releases/latest/download/MatchQueue-Setup.exe` を指しているため、これがないとボタンが壊れる

## 前提・オーナー要望

- Web ベースの UI。Node.js サーバを手動で立てるのは不可 → Electron アプリ（インストーラでスタートメニュー登録）。
- 参加表明は YouTube チャットのコマンド。**ゲーム内ID 必須**（`!参加 ID`）。
- 次の対戦は UI 表示 + YouTube チャット投稿 + OBS オーバーレイ。
- 将来：配信画面キャプチャで勝敗を自動判定（未着手）。

## コマンド

- `npm start` — 開発起動（`scripts/start.js` 経由。ELECTRON_RUN_AS_NODE が残る環境対策）
- `npm test` — ユニットテスト（node:test、`test/*.test.js`）
- `npm run smoke` — 一時データで自動操作し `.smoke/` に各画面のスクリーンショットを保存（UI 変更後の確認用）
- `npm run guide-shots` — 使い方ガイド（`docs/guide.md`）用のスクリーンショットを `docs/images/guide/` に撮り直す（`scripts/guide-shots.js`）。UI を変えたら実行
- `npm run video` — 使い方動画を `video/MatchQueue-使い方.mp4` に撮る（`scripts/video.js`。ffmpeg が必要。アプリは画面外に 1707×960 で描画、
  ダミーのゲーム画面 `scripts/video/stream.html` にオーバーレイを重ね、字幕と合成。疑似カーソルは popover で `<dialog>` より手前に出す）
- `npm run dist` — Windows インストーラ生成（`dist/MatchQueue Setup x.y.z.exe`）

## 構成

- `src/main/engine.js` — 対戦進行エンジン（Electron 非依存・テスト対象）。状態変化で `change`、投稿文で `post` を emit
- `src/main/main.js` — Electron メイン。IPC の `actions` 表が画面からの操作の入口
- `src/main/youtube.js` — YouTube Data API v3（fetch 直叩き、OAuth ループバック + PKCE、チャットのポーリング/投稿）
- `src/main/poster.js` — 投稿キュー（告知優先・最低間隔・返信まとめ・200 文字制限）
- `src/main/server.js` — 127.0.0.1 の HTTP サーバ（`/overlay`、SSE `/events`、`/oauth/callback`）既定ポート 17800
- `src/main/onecomme.js` — わんコメ連携（プラグインの配置、転送されたコメントの受信・重複除去）
- `src/onecomme/plugin.js` — わんコメに入れるプラグインのテンプレート（`__PORT__` / `__TOKEN__` を置換）
- `src/main/store.js` — userData（`%APPDATA%/MatchQueue`）に JSON 保存。配信回の履歴は `sessions/`
- `src/renderer/` — 管理画面（素の HTML/JS、CSP あり、インラインスクリプト不可）
- `src/overlay/overlay.html` — OBS ブラウザソース用（1920×1080、透過）
- `docs/concept.md` — 検討資料 / `docs/youtube-setup.md` — Google Cloud 初期設定手順（ユーザー向け）
- `docs/guide.md` — 使い方ガイド（配信者向け。ゲーム別の設定・配信中の操作・視聴者への案内文）。README はセットアップ中心、配信中の使い方はこちら
- 初期のイメージ画面（`mockups/`）は 2026-09-24 に削除（git 履歴には残っている）

## 実装上の注意

- 依存はビルド用の electron / electron-builder のみ。ランタイム依存を増やさない方針。
- プレイヤーのキーは `yt:<channelId>` / `manual:<n>` / `host`（配信者）。
- 試合は `current.teams = [[key...], [key...]]`（1チーム 1〜4・10・12 人）。連勝は `champ`（チームのキーをソートして `+` 連結した teamId）で管理。
- 協力プレイは `data.party = { no, guests, stays, dead, reserved, target }`（配信者は暗黙で常に参加）。対戦の `current` とは排他。
  `reserved` = 死亡で空いたが次のプレイまで補充しない枠数。履歴は `type: 'coop'` で対戦と同じ `history` に入る。
- `npm run smoke` はポート 17899 を使う（本番起動中の 17800 と衝突しないように）。
- 配信者が YouTube チャットで `!参加` しても `host` とは別人扱い（`yt:<自分のチャンネル>`）。配信者の参加は画面で操作する。
- チャット接続直後の 1 ページ目は過去ログなのでコマンド処理しない。
- 秘密情報（クライアントシークレット・トークン）は Electron safeStorage で暗号化して `youtube.json` に保存。
- API クォータ（既定 10,000/日）：チャット取得 ≒5、投稿 ≒50 として推定表示。

## 未決事項・次の候補

- 対象ゲーム名、Bot 投稿アカウント、OBS 利用有無（`docs/concept.md` 7章）
- 実配信での YouTube 連携の検証（OAuth・チャット取得・投稿・クォータ実測）
- アプリアイコン、総当たり/トーナメント形式、勝敗自動判定

## 作業ルール

- ドキュメント・UI 文言は日本語。
- 決定事項や進捗が出たらこのファイルに追記していく。
