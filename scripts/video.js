'use strict';
// 使い方動画を撮る。`npm run video` で実行 → video/MatchQueue-使い方.mp4
// アプリ（画面外に描画）・ダミーのゲーム画面＋配信オーバーレイ（scripts/video/stream.html）・字幕を
// 1920×1080 に合成して ffmpeg に渡す。視聴者のコメントはわんコメのプラグイン経由で流す。

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { BrowserWindow } = require('electron');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1920, H = 1080, TOP = 960, FPS = 15;

const CAPTION_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:1920px;height:120px;overflow:hidden;background:#10131c;font-family:"Yu Gothic UI","Meiryo",sans-serif;color:#fff}
.bar{position:absolute;left:0;right:0;top:0;height:4px;background:linear-gradient(90deg,#ffb347,#ff5f6d,#6a82fb,#42e695)}
.tag{position:absolute;left:32px;top:50%;transform:translateY(-50%);font-size:22px;font-weight:700;color:#9fb3ff;letter-spacing:.04em}
#t{position:absolute;left:260px;right:40px;top:50%;transform:translateY(-50%);font-size:40px;font-weight:700;line-height:1.3}
#t small{display:block;font-size:26px;font-weight:400;color:#c9d1e6}
</style><div class="bar"></div><div class="tag" id="tag">MatchQueue 使い方</div><div id="t"></div>
<script>window.set=(t,s,tag)=>{document.getElementById('t').innerHTML=t+(s?'<small>'+s+'</small>':'');if(tag)document.getElementById('tag').textContent=tag;}</script>`;

// アプリの画面に入れる「疑似マウスカーソル」。<dialog> より手前に出すため popover（最上位レイヤー）を使う
const CURSOR_JS = `(() => {
  if (window.__cur) return;
  const c = document.createElement('div');
  c.setAttribute('popover', 'manual');
  c.style.cssText = 'position:fixed;inset:auto;left:0;top:0;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;width:40px;height:40px;transition:none';
  c.innerHTML = '<svg width="34" height="40" viewBox="0 0 17 20" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.6))"><path d="M1 1 L1 16 L5 12.5 L8 19 L10.5 18 L7.6 11.6 L13 11.6 Z" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/></svg>'
    + '<div id="__ring" style="position:absolute;left:-26px;top:-26px;width:52px;height:52px;border-radius:50%;border:4px solid #ffd23f;opacity:0"></div>';
  document.body.appendChild(c);
  const st = { x: 900, y: 520 };
  const top = () => { try { if (c.matches(':popover-open')) c.hidePopover(); c.showPopover(); } catch {} };
  const place = () => { c.style.left = st.x + 'px'; c.style.top = st.y + 'px'; };
  const ease = (t) => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  const el = (sel) => { const e = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!e) throw new Error('not found: ' + sel); return e; };
  const to = async (sel, ms = 650) => {
    const e = el(sel); e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect();
    const tx = r.left + Math.min(r.width / 2, 60), ty = r.top + r.height / 2;
    const fx = st.x, fy = st.y, t0 = performance.now();
    top();
    await new Promise((res) => { const f = (now) => { const k = Math.min(1, (now - t0) / ms); st.x = fx + (tx - fx) * ease(k); st.y = fy + (ty - fy) * ease(k); place(); k < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); });
    return e;
  };
  const ring = () => { const r = document.getElementById('__ring'); r.animate([{ opacity: 1, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 450 }); };
  window.__cur = {
    to, top,
    async click(sel) { const e = await to(sel); await new Promise((r) => setTimeout(r, 120)); ring(); e.click(); top(); await new Promise((r) => setTimeout(r, 200)); },
    async type(sel, text) { const e = await to(sel); ring(); e.focus(); e.value = ''; for (const ch of text) { e.value += ch; e.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 110)); } },
    async select(sel, value) { const e = await to(sel); ring(); await new Promise((r) => setTimeout(r, 300)); e.value = value; e.dispatchEvent(new Event('change', { bubbles: true })); },
    async slide(sel, from, to2, ms = 1200) { const e = await to(sel); ring(); const t0 = performance.now(); await new Promise((res) => { const f = (now) => { const k = Math.min(1, (now - t0) / ms); e.value = Math.round(from + (to2 - from) * ease(k)); e.dispatchEvent(new Event('input', { bubbles: true })); k < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); }); e.dispatchEvent(new Event('change', { bubbles: true })); },
  };
  place(); top();
})()`;

module.exports = async function video({ app, win, actions, engine, clearChat }) {
  const work = process.env.MATCHQUEUE_SMOKE;
  const outDir = path.join(__dirname, '..', 'video');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'MatchQueue-使い方.mp4');
  const result = (o) => fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(o, null, 2));
  let ff = null;
  let recording = false;
  let loopDone = null;

  try {
    const port = 17897;
    await actions.updateSettings({ server: { port }, hostName: 'きじとら', autoPost: true });
    await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
    win.webContents.setFrameRate(30);
    actions.newSession({ hostName: 'きじとら' });

    const off = (w, h) => new BrowserWindow({ width: w, height: h, useContentSize: true, show: false, webPreferences: { offscreen: true, backgroundThrottling: false } });
    const streamWin = off(W, H);
    streamWin.webContents.setFrameRate(30);
    await streamWin.loadFile(path.join(__dirname, 'video', 'stream.html'), { query: { port: String(port) } });
    const capWin = off(W, H - TOP);
    await capWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(CAPTION_HTML));

    const js = (code) => win.webContents.executeJavaScript(code);
    const sjs = (code) => streamWin.webContents.executeJavaScript(code);
    const q = (v) => JSON.stringify(v);
    await js(CURSOR_JS);
    const cur = {
      click: (sel) => js(`__cur.click(${q(sel)})`),
      to: (sel) => js(`__cur.to(${q(sel)}).then(() => 0)`),
      type: (sel, t) => js(`__cur.type(${q(sel)}, ${q(t)})`),
      select: (sel, v) => js(`__cur.select(${q(sel)}, ${q(v)})`),
      slide: (sel, a, b) => js(`__cur.slide(${q(sel)}, ${a}, ${b})`),
    };
    const view = (v) => js(`document.querySelector('nav button[data-v="${v}"]').click()`);

    // ---------- 合成 ----------
    let mode = 'stream';
    let capImg = null;
    const caption = async (t, s = '', tag = '') => {
      await capWin.webContents.executeJavaScript(`set(${q(t)}, ${q(s)}, ${q(tag)})`);
      await sleep(120);
      capWin.webContents.invalidate();
      await sleep(60);
      capImg = await capWin.webContents.capturePage();
    };
    const bg = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) { bg[i * 4] = 0x1c; bg[i * 4 + 1] = 0x13; bg[i * 4 + 2] = 0x10; bg[i * 4 + 3] = 255; }
    const blit = (out, img, dx, dy) => {
      const { width, height } = img.getSize();
      const src = img.toBitmap();
      for (let y = 0; y < height; y++) src.copy(out, ((dy + y) * W + dx) * 4, y * width * 4, (y + 1) * width * 4);
    };
    const fit = (img, w, h) => { const s = img.getSize(); return s.width === w && s.height === h ? img : img.resize({ width: w, height: h, quality: 'good' }); };
    const AW = 1707, AX = Math.round((W - AW) / 2);
    const compose = async () => {
      const out = Buffer.from(bg);
      if (mode === 'app') blit(out, fit(await win.webContents.capturePage(), AW, TOP), AX, 0);
      else if (mode === 'stream') blit(out, fit(await streamWin.webContents.capturePage(), AW, TOP), AX, 0);
      else {
        const [a, b] = await Promise.all([win.webContents.capturePage(), streamWin.webContents.capturePage()]);
        blit(out, fit(a, 944, 531), 12, 214);
        blit(out, fit(b, 944, 531), W - 944 - 12, 214);
      }
      if (capImg) blit(out, fit(capImg, W, H - TOP), 0, TOP);
      return out;
    };

    const ffmpeg = process.env.FFMPEG || 'ffmpeg';
    ff = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile], { stdio: ['pipe', 'inherit', 'inherit'] });
    const ffExit = once(ff, 'exit');
    const startRec = () => {
      recording = true;
      const t0 = Date.now();
      let n = 0;
      loopDone = (async () => {
        while (recording) {
          const wait = t0 + (n * 1000) / FPS - Date.now();
          if (wait > 0) { await sleep(wait); continue; }
          const buf = await compose();
          const due = Math.floor(((Date.now() - t0) * FPS) / 1000);
          const k = Math.max(1, due - n);
          for (let i = 0; i < k; i++) if (!ff.stdin.write(buf)) await once(ff.stdin, 'drain');
          n += k;
        }
      })();
    };

    // わんコメの代わりにプラグインを直接呼ぶ
    const plugin = require(path.join(actions.ocInstall(), 'plugin.js'));
    plugin.init();
    let seq = 0;
    const say = async (name, text, wait = 900) => {
      plugin.subscribe('comments', { comments: [{ service: 'youtube', data: { id: `v${++seq}`, userId: `UC_${Buffer.from(name).toString('hex')}`, name, comment: text, timestamp: String(Date.now()) } }] });
      await sleep(wait);
    };

    await sleep(2500); // オーバーレイの接続を待つ

    // ================= 撮影 =================
    await sjs(`showCard('配信の対戦を、かんたん進行', '視聴者参加型の対戦・協力プレイの順番待ちと告知を<br>まとめて管理する配信者向けツール')`);
    await caption('MatchQueue の使い方', '起動 → セットアップ → 配信中の操作 の流れを紹介します');
    startRec();
    await sleep(4500);

    await sjs('hideCard()');
    // --- 1. 起動時のセットアップ（指定したプレイヤー 10先） ---
    mode = 'app';
    await js('openWizard("start")');
    await caption('① アプリを起動すると「配信の準備」画面が出ます', '前回の続きから始めるか、新しく配信をセットアップするかを選びます', '① セットアップ');
    await sleep(3500);
    await cur.click('#wiz [data-wz="new"]');
    await caption('ジャンルを選びます', '対戦ゲーム／協力プレイ（エルデンリング・ダークソウル）／協力プレイ（地球防衛軍）');
    await sleep(2500);
    await cur.click('#wiz [data-genre="versus"]');
    await caption('参加のしかたを選びます', '途中参加型 = 視聴者がチャットで参加 ／ 指定したプレイヤー = 決まった 2 人で 10先 など');
    await sleep(3000);
    await cur.click('#wiz [data-entry="fixed"]');
    await caption('今回は「指定したプレイヤー」で 2 人の 10先', '自分が出る時は「自分（配信者）」にチェック。ゲーム内ID は任意です');
    await sleep(1200);
    await cur.click('#wzP1host');
    await sleep(500);
    await cur.type('#wzP2', 'すみ');
    await cur.type('#wzP2id', 'sumi_01');
    await sleep(400);
    await caption('使用ゲームと試合本数を入れます', '10先 = 先に 10 本取った方の勝ち');
    await cur.type('#wzFGame', 'スト6');
    await cur.select('#wzFirstTo', '10');
    await sleep(1500);
    await cur.click('#wzFixed button[type="submit"]');
    await caption('最後に「配信レイアウトの設定をしますか？」', '「今はしない」を選んでも、あとから画面左の「配信オーバーレイ」でいつでも変更できます');
    await sleep(3500);
    await cur.click('#wiz [data-layout="yes"]');
    await sleep(800);
    await js(`document.querySelector('main').scrollTop = 0`);
    await caption('② 配信オーバーレイ：OBS の「ブラウザ」ソースにこの URL を追加', 'プレビューの中でドラッグすると位置、ホイールで大きさを変えられます', '② 配信レイアウト');
    await cur.to('#ovUrl');
    await sleep(3000);
    await cur.select('#lySel', 'match');
    await caption('「現在の対戦」の中の部分ごとの大きさも調整できます', '結果の一覧は最初から 10先 の本数分の枠を確保するので、試合が進んでも位置が動きません');
    await sleep(1200);
    await cur.slide('[data-part="games"]', 100, 140);
    await sleep(1500);
    await cur.slide('[data-part="games"]', 140, 100);
    await sleep(1200);

    mode = 'stream';
    await caption('配信画面ではゲームの上に対戦カードが表示されます', '（ゲーム画面は説明用のダミーです）');
    await sleep(5000);

    // --- 3. 配信中：勝敗の記録 ---
    await view('dash');
    await sleep(500);
    mode = 'split';
    await caption('③ 1 本終わるごとに、勝った側のボタンを押すだけ', 'キーボードの 1 / 2 でも OK。左がアプリ、右が配信画面', '③ 配信中の操作');
    await sleep(2500);
    for (const s of [1, 1, 2, 1]) { await cur.click(`.winbtns .win.p${s}`); await sleep(1300); }
    await caption('特別ルール（ON/OFF できます）', '点差がついた状態でマッチポイントになると「次の 1 本 = 3000万ポイント」');
    await cur.click('#qBonus');
    await sleep(2000);
    await caption('（早送り）', '');
    for (const s of [1, 2, 1, 2, 1, 2, 1, 2, 1]) { actions.result(s); await sleep(250); }
    await sleep(800);
    await caption('きじとら 8 - 5 すみ … ここで きじとら が取るとマッチポイント', '');
    await cur.click('.winbtns .win.p1');
    await sleep(800);
    mode = 'stream';
    await caption('特別ルール発動！', 'ギラギラの文字で配信画面にも表示されます');
    await sleep(5000);
    mode = 'split';
    await caption('ここで すみ さんが取ると…', '');
    await sleep(1200);
    await cur.click('.winbtns .win.p2');
    await sleep(300);
    mode = 'stream';
    await caption('先取数に届いたら「勝者 〇〇！！」のテロップ', '決着したら、同じ 2 人で次の対戦が自動で組まれます');
    await sleep(6500);

    // --- 4. ゲームの切り替え・ルーレット ---
    await actions.updateSettings({ games: { list: ['スト6', '鉄拳8', 'ギルティギア'], every: 0, order: 'random' } });
    await sleep(500);
    mode = 'split';
    await caption('④ 使うゲームを複数登録して、数試合ごとに切り替え', '「🎲 ルーレット」で次のゲームを抽選すると、配信画面でも演出が出ます', '④ ゲーム切り替え');
    await sleep(2500);
    await cur.click('#gbSpin');
    await sleep(600);
    mode = 'stream';
    await sleep(5000);

    // --- 5. 途中参加型 ---
    mode = 'app';
    await caption('⑤ 視聴者参加型にしたい時は「＋ 新しい配信を始める」', 'セットアップ画面がジャンル選択から開きます', '⑤ 途中参加型');
    await sleep(1500);
    await cur.click('#newSessionHead');
    await sleep(1200);
    await cur.click('#wiz [data-genre="versus"]');
    await sleep(800);
    await cur.click('#wiz [data-entry="open"]');
    await caption('「途中参加型」：使用ゲーム・人数・進め方・試合本数を選びます', 'ローテーション = 全員に均等に出番、勝ち抜き = 勝った人が残る');
    await cur.type('#wzOGame', 'スマブラ');
    await cur.select('#wzTeam', '1');
    await cur.select('#wzMode', 'rotation');
    await cur.select('#wzOFirstTo', '1');
    await sleep(1200);
    await cur.click('#wzOpen button[type="submit"]');
    await sleep(1200);
    await cur.click('#wiz [data-layout="no"]');
    await caption('レイアウトの設定は「今はしない」でも大丈夫', 'あとから画面左の「配信オーバーレイ」でいつでも変更できます');
    await sleep(3500);
    await cur.click('#wiz [data-wzclose]');
    clearChat();
    await caption('視聴者はチャットで「!参加 ゲーム内ID」と打つだけ', 'YouTube のチャットを わんコメ 経由（または YouTube API）で読み取り、待機列に並べます');
    await sleep(1200);
    await say('たけのこ隊長', 'こんばんは！');
    await say('たけのこ隊長', '!参加 Takenoko#1234');
    await say('sora_gg', '!参加 SORA-77');
    await say('みけねこ', '!参加 mike_neko');
    await say('Kenji', '!参加 KNJ_99');
    await say('ぽんず', '!順番', 1500);
    await caption('チャットへの告知文は「チャット投稿候補」に並びます', 'コピーしてチャットに貼るだけ（YouTube API 連携なら自動投稿）');
    await cur.to('#candList');
    await sleep(3500);
    mode = 'stream';
    await caption('配信画面には参加方法・待機列・次の対戦が表示されます', '');
    await say('ユウ', '!参加 yuu_0', 4000);
    mode = 'split';
    await caption('勝敗を押すと、次の対戦が自動で組まれます', '');
    await cur.click('.winbtns .win.p1');
    await sleep(3500);

    // --- 6. 協力プレイ ---
    mode = 'app';
    await caption('⑥ 協力プレイ（エルデンリング・ダークソウル・地球防衛軍）にも対応', 'あなたのパーティーに視聴者がゲストで参加します', '⑥ 協力プレイ');
    await cur.click('#newSessionHead');
    await sleep(1000);
    await cur.click('#wiz [data-genre="souls"]');
    await sleep(600);
    await cur.type('#wzCGame', 'エルデンリング');
    await cur.select('#wzParty', '3');
    await sleep(800);
    await cur.click('#wzCoop button[type="submit"]');
    await sleep(900);
    await cur.click('#wiz [data-layout="no"]');
    await sleep(1200);
    await cur.click('#wiz [data-wzclose]');
    clearChat();
    await sjs(`setScene('boss')`);
    await say('褪せ人A', '!参加 ロジェール好き', 600);
    await say('sora_gg', '!参加 SORA', 600);
    await say('みけねこ', '!参加 ねこ騎士', 600);
    await say('Kenji', '!参加 KNJ', 600);
    actions.setTarget('名もなき影の王');
    await sleep(800);
    await caption('ゲストが倒れたら「死亡」：その人だけ列の最後尾へ', 'ボス撃破・全滅でゲストは交代。ボス名は告知・配信画面にも出ます');
    await sleep(1500);
    await cur.click('#partyBox .death');
    await sleep(2500);
    mode = 'stream';
    await sleep(4000);
    mode = 'split';
    await caption('ボスを倒したら「撃破」→ 次のゲストに交代', '');
    await cur.click('#coopBtns .win.clear');
    await sleep(4000);

    // --- おわり ---
    await sjs(`showCard('詳しくは「使い方ガイド」へ', 'github.com/kijitora-no-hito/matchqueue<br>ゲーム別の設定・視聴者への案内文も載っています')`);
    mode = 'stream';
    await caption('MatchQueue', 'ダウンロード・使い方ガイドは GitHub から');
    await sleep(5000);

    recording = false;
    await loopDone;
    ff.stdin.end();
    const [code] = await ffExit;
    plugin.destroy();
    result({ ok: code === 0, file: outFile, ffmpeg: code });
  } catch (e) {
    recording = false;
    try { await loopDone; } catch {}
    try { ff && ff.stdin.end(); } catch {}
    result({ ok: false, error: String((e && e.stack) || e) });
  }
  app.quit();
};
