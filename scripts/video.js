'use strict';
// 使い方動画を撮る。`npm run video` で実行 → video/MatchQueue-使い方.mp4
// アプリ（画面外に描画）・ダミーのゲーム画面＋配信オーバーレイ（scripts/video/stream.html）・字幕・解説役の立ち絵を
// 1920×1080 に合成して ffmpeg に渡し、最後にナレーション（VOICEVOX）と BGM を重ねる。
// BGM・立ち絵・VOICEVOX の場所は video.local.json（git 管理外）。無ければ音声・立ち絵なしで撮る。

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { BrowserWindow, nativeImage } = require('electron');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1920, H = 1080, TOP = 960, FPS = 15;
const ROOT = path.join(__dirname, '..');
const P1 = 'きじとら', P2 = 'きじしろ';
const GAMES = ['OMG', 'オラトリオタングラム', 'ストリートファイター6'];
// ゲームごとのダミー画面（robo1 = 初期のローポリ風ロボット、robo2 = 少し高精細・空中ダッシュ、fight = 格闘）
const SCENES = ['robo1', 'robo2', 'fight'];

// ---------- 台本：[テロップ, 字幕（話す内容）, 読み（省略時は字幕）, 立ち絵の番号] ----------
const LINES = {
  title: ['MatchQueue の使い方', 'ずんだもんなのだ。配信の視聴者参加型の対戦を、かんたんに進行できるアプリ「MatchQueue」の使い方を紹介するのだ！',
    'ずんだもんなのだ。配信の、視聴者参加型の対戦を、かんたんに進行できるアプリ、マッチキューの使い方を紹介するのだ！', 4],
  start: ['① 起動すると「配信の準備」画面', 'アプリを起動すると、まず「配信の準備」画面が出るのだ。前回の続きから始めるか、新しくセットアップするかを選ぶのだ。', null, 20],
  genre: ['ジャンルを選ぶ', 'ジャンルは、対戦ゲームと協力プレイから選べるのだ。', null, 20],
  entry: ['参加のしかたを選ぶ', '視聴者がチャットで参加する「途中参加型」と、決まった 2 人で戦う「指定したプレイヤー」があるのだ。',
    '視聴者がチャットで参加する、途中参加型と、決まった2人で戦う、指定したプレイヤーがあるのだ。', 2],
  fixed: [`今回は ${P1} vs ${P2} の 10先`, `今回は、${P1}さんと${P2}さんの 10先にするのだ。自分が出る時は「自分（配信者）」にチェックするだけなのだ。`,
    `今回は、${P1}さんと、${P2}さんの、じゅっせんにするのだ。自分が出る時は、自分にチェックするだけなのだ。`, 15],
  game: ['使用ゲームと試合本数', '使うゲームと試合本数を入れるのだ。10先は、先に 10 本取った方の勝ちなのだ。',
    '使うゲームと、試合本数を入れるのだ。じゅっせんは、先に10本取った方の勝ちなのだ。', 20],
  layoutQ: ['最後に「配信レイアウトの設定をしますか？」', '最後に、配信レイアウトを設定するか聞かれるのだ。「今はしない」を選んでも、あとからいつでも変更できるのだ。',
    '最後に、配信レイアウトを設定するか聞かれるのだ。今はしないを選んでも、あとからいつでも変更できるのだ。', 2],
  obs: ['② OBS の「ブラウザ」ソースにこの URL を追加', 'OBS の「ブラウザ」ソースにこの URL を追加すると、配信画面に表示されるのだ。',
    'オービーエスの、ブラウザソースに、このユーアールエルを追加すると、配信画面に表示されるのだ。', 20],
  parts: ['プレビューで位置と大きさを調整', 'プレビューの中でドラッグすると位置、ホイールで大きさを変えられるのだ。部分ごとの大きさも調整できるのだ。',
    'プレビューの中で、ドラッグすると位置、ホイールで大きさを変えられるのだ。部分ごとの大きさも、調整できるのだ。', 20],
  stream: ['ゲームの上に対戦カード', '配信画面では、ゲームの上にこんなふうに対戦カードが出るのだ。スコアと、1 本ごとの勝ち負けも表示されるのだ。',
    '配信画面では、ゲームの上に、こんなふうに対戦カードが出るのだ。スコアと、1本ごとの勝ち負けも表示されるのだ。', 15],
  games: ['③ 使うゲームを登録', `今日は ${GAMES.join('、')} の 3 つを遊ぶのだ。候補に 1 行ずつ入れるのだ。`,
    '今日は、オーエムジー、オラトリオタングラム、ストリートファイターシックスの、3つを遊ぶのだ。候補に1行ずつ入れるのだ。', 15],
  gamesRule: ['3 本ごと → 一巡したらルーレット', '10先 の途中でも 3 本ごとに切り替えて、一巡したら、あとは 3 本ごとにルーレットで決めるのだ。',
    'じゅっせんの途中でも、3本ごとに切り替えて、一巡したら、あとは3本ごとに、ルーレットで決めるのだ。', 30],
  win: ['④ 1 本終わるごとに勝った側のボタン', '1 本終わるごとに、勝った方のボタンを押すだけなのだ。キーボードの 1 と 2 でもいいのだ。',
    '1本終わるごとに、勝った方のボタンを押すだけなのだ。キーボードの、1と2でもいいのだ。', 15],
  third: ['OMG の 3 本目', 'OMG はこれで 3 本目なのだ。', 'オーエムジーは、これで3本目なのだ。', 15],
  next: ['3 本ごとに次のゲームへ', '3 本終わったので、10先 の途中でも、次のオラトリオタングラムに自動で切り替わったのだ。配信画面とチャットでもお知らせするのだ。',
    '3本終わったので、じゅっせんの途中でも、次の、オラトリオタングラムに、自動で切り替わったのだ。配信画面と、チャットでもお知らせするのだ。', 37],
  st6: ['次はストリートファイター6', 'オラトリオタングラムも 3 本終わって、ストリートファイター6 になったのだ。', 'オラトリオタングラムも3本終わって、ストリートファイターシックスになったのだ。', 15],
  roulette: ['一巡したらルーレット！', '3 つのゲームを一巡したので、次はルーレットで決めるのだ！何が出るかな？',
    '3つのゲームを一巡したので、次はルーレットで決めるのだ！何が出るかな？', 7],
  bonus: ['特別ルール（ON / OFF できる）', '特別ルールをオンにすると、点差がついたマッチポイントで、次の 1 本が 3000万ポイントになるのだ。',
    '特別ルールをオンにすると、点差がついたマッチポイントで、次の1本が、3000万ポイントになるのだ。', 20],
  mp: [`${P1} 8 - 2 ${P2}`, `ここで${P1}さんが取ると、マッチポイントなのだ。`, `ここで、${P1}さんが取ると、マッチポイントなのだ。`, 2],
  bonusOn: ['特別ルール発動！', '出たのだ！次の試合を取った方に 3000万ポイントなのだ！', '出たのだ！次の試合を取った方に、3000万ポイントなのだ！', 37],
  rev: [`ここで ${P2} さんが取ると…`, `ここで${P2}さんが取ると……`, `ここで、${P2}さんが取ると。`, 27],
  telop: ['「勝者 〇〇！！」のテロップ', '大逆転なのだ！先取数に届くと、勝者のテロップが出て、対戦はいったん終わりなのだ。',
    '大逆転なのだ！先取数に届くと、勝者のテロップが出て、対戦は、いったん終わりなのだ。', 7],
  again: ['もう一度やる時は', '次の対戦は自動では組まれないのだ。もう一度やる時は「同じ 2 人でもう一度」を押すのだ。',
    '次の対戦は、自動では組まれないのだ。もう一度やる時は、同じ2人でもう一度、を押すのだ。', 1],
  open: ['⑤ 視聴者参加型は「途中参加型」', '視聴者に参加してもらう時は、「新しい配信を始める」から「途中参加型」を選ぶのだ。',
    '視聴者に参加してもらう時は、新しい配信を始めるから、途中参加型を選ぶのだ。', 20],
  later: ['レイアウトは「今はしない」でも大丈夫', 'レイアウトはあとから「配信オーバーレイ」で変更できるので、今はしないでも大丈夫なのだ。',
    'レイアウトは、あとから、配信オーバーレイで変更できるので、今はしないでも大丈夫なのだ。', 2],
  chat: ['視聴者はチャットで「!参加 ゲーム内ID」', '視聴者は、チャットで「!参加 ゲーム内ID」と打つだけなのだ。順番に待機列に並ぶのだ。',
    '視聴者は、チャットで、参加、ゲーム内IDと打つだけなのだ。順番に、待機列に並ぶのだ。', 33],
  cand: ['お知らせは「チャット投稿候補」に並ぶ', 'チャットへのお知らせは投稿候補に並ぶので、コピーして貼るだけなのだ。',
    'チャットへのお知らせは、投稿候補に並ぶので、コピーして貼るだけなのだ。', 20],
  openStream: ['参加方法・待機列・次の対戦を表示', '配信画面には、参加のしかたと待機列、次の対戦が出るのだ。勝敗を押せば、次の人に交代なのだ。',
    '配信画面には、参加のしかたと、待機列、次の対戦が出るのだ。勝敗を押せば、次の人に交代なのだ。', 15],
  coop: ['⑥ 協力プレイにも対応', 'エルデンリングや地球防衛軍みたいな、協力プレイにも対応しているのだ。視聴者がゲストで参加するのだ。',
    'エルデンリングや、地球防衛軍みたいな、協力プレイにも対応しているのだ。視聴者が、ゲストで参加するのだ。', 2],
  death: ['ゲストが倒れたら「死亡」', 'ゲストが倒れたら「死亡」を押すと、その人だけ列の最後尾に回るのだ。', 'ゲストが倒れたら、死亡を押すと、その人だけ、列の最後尾に回るのだ。', 20],
  clear: ['ボス撃破 → 次のゲストに交代', 'ボスを倒したら「撃破」を押して、次のゲストに交代なのだ。', 'ボスを倒したら、撃破を押して、次のゲストに交代なのだ。', 7],
  end: ['詳しくは「使い方ガイド」へ', '詳しい使い方は GitHub の使い方ガイドに載っているのだ。みんなも使ってみてほしいのだ！',
    '詳しい使い方は、ギットハブの使い方ガイドに載っているのだ。みんなも使ってみてほしいのだ！', 30],
};

const CAPTION_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;width:1920px;height:120px;overflow:hidden;background:#10131c;font-family:"Yu Gothic UI","Meiryo",sans-serif;color:#fff}
.bar{position:absolute;left:0;right:0;top:0;height:4px;background:linear-gradient(90deg,#ffb347,#ff5f6d,#6a82fb,#42e695)}
.tag{position:absolute;left:28px;top:50%;transform:translateY(-50%);font-size:22px;font-weight:700;color:#9fb3ff;letter-spacing:.04em;width:200px}
#t{position:absolute;left:240px;right:330px;top:50%;transform:translateY(-50%);font-size:36px;font-weight:800;line-height:1.25}
#t small{display:block;font-size:25px;font-weight:400;color:#e3e8f5;margin-top:4px}
</style><div class="bar"></div><div class="tag" id="tag">MatchQueue 使い方</div><div id="t"></div>
<script>window.set=(t,s,tag)=>{const e=document.getElementById('t');e.innerHTML='';const b=document.createElement('div');b.textContent=t;e.appendChild(b);if(s){const m=document.createElement('small');m.textContent=s;e.appendChild(m);}if(tag)document.getElementById('tag').textContent=tag;}</script>`;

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
    const tx = r.left + Math.min(r.width / 2, 60), ty = r.top + Math.min(r.height / 2, 40);
    const fx = st.x, fy = st.y, t0 = performance.now();
    top();
    await new Promise((res) => { const f = (now) => { const k = Math.min(1, (now - t0) / ms); st.x = fx + (tx - fx) * ease(k); st.y = fy + (ty - fy) * ease(k); place(); k < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); });
    return e;
  };
  const ring = () => { const r = document.getElementById('__ring'); r.animate([{ opacity: 1, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 450 }); };
  window.__cur = {
    to, top,
    async click(sel) { const e = await to(sel); await new Promise((r) => setTimeout(r, 120)); ring(); e.click(); top(); await new Promise((r) => setTimeout(r, 200)); },
    async type(sel, text) { const e = await to(sel); ring(); e.focus(); e.value = ''; for (const ch of text) { e.value += ch; e.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, ch === '\\n' ? 250 : 90)); } },
    async select(sel, value) { const e = await to(sel); ring(); await new Promise((r) => setTimeout(r, 300)); e.value = value; e.dispatchEvent(new Event('change', { bubbles: true })); },
    async slide(sel, from, to2, ms = 1200) { const e = await to(sel); ring(); const t0 = performance.now(); await new Promise((res) => { const f = (now) => { const k = Math.min(1, (now - t0) / ms); e.value = Math.round(from + (to2 - from) * ease(k)); e.dispatchEvent(new Event('input', { bubbles: true })); k < 1 ? requestAnimationFrame(f) : res(); }; requestAnimationFrame(f); }); e.dispatchEvent(new Event('change', { bubbles: true })); },
  };
  place(); top();
})()`;

function loadLocal() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'video.local.json'), 'utf8')); } catch { return {}; }
}

// WAV の長さ（秒）
function wavSeconds(file) {
  const b = fs.readFileSync(file);
  let p = 12, rate = 24000, ch = 1, bits = 16;
  while (p + 8 <= b.length) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') { ch = b.readUInt16LE(p + 10); rate = b.readUInt32LE(p + 12); bits = b.readUInt16LE(p + 22); }
    if (id === 'data') return size / (rate * ch * (bits / 8));
    p += 8 + size + (size & 1);
  }
  return 0;
}

// VOICEVOX で読み上げ（同じ内容はキャッシュを使う）
async function synth(text, vv, dir) {
  const key = require('node:crypto').createHash('sha1').update(JSON.stringify([text, vv.speaker, vv.speed])).digest('hex').slice(0, 16);
  const file = path.join(dir, `${key}.wav`);
  if (!fs.existsSync(file)) {
    const base = vv.url || 'http://127.0.0.1:50021';
    const q = await (await fetch(`${base}/audio_query?${new URLSearchParams({ text, speaker: String(vv.speaker) })}`, { method: 'POST' })).json();
    Object.assign(q, { speedScale: vv.speed || 1, prePhonemeLength: 0.05, postPhonemeLength: 0.1 });
    const r = await fetch(`${base}/synthesis?speaker=${vv.speaker}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q) });
    if (!r.ok) throw new Error(`VOICEVOX: ${r.status}`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  return { file, sec: wavSeconds(file) };
}

// 透過 PNG の立ち絵を、余白を切り落として高さ h に縮小（BGRA）
function loadSprite(file, h) {
  const img = nativeImage.createFromPath(file);
  if (img.isEmpty()) return null;
  const full = img.getSize();
  const small = img.resize({ height: 800 });
  const ss = small.getSize(), bm = small.toBitmap();
  let x0 = ss.width, y0 = ss.height, x1 = 0, y1 = 0;
  for (let y = 0; y < ss.height; y++) for (let x = 0; x < ss.width; x++) {
    if (bm[(y * ss.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const k = full.height / ss.height;
  const crop = img.crop({ x: Math.max(0, Math.floor(x0 * k)), y: Math.max(0, Math.floor(y0 * k)), width: Math.ceil((x1 - x0 + 1) * k), height: Math.ceil((y1 - y0 + 1) * k) });
  const out = crop.resize({ height: h, quality: 'best' });
  const { width, height } = out.getSize();
  const px = out.toBitmap();
  let premul = true;
  for (let i = 0; i < px.length; i += 4) if (px[i] > px[i + 3] || px[i + 1] > px[i + 3] || px[i + 2] > px[i + 3]) { premul = false; break; }
  return { width, height, px, premul };
}

module.exports = async function video({ app, win, actions, engine, clearChat }) {
  const work = process.env.MATCHQUEUE_SMOKE;
  const outDir = path.join(ROOT, 'video');
  const cacheDir = path.join(outDir, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const outFile = path.join(outDir, 'MatchQueue-使い方.mp4');
  const rawFile = path.join(work, 'video-raw.mp4');
  const result = (o) => fs.writeFileSync(path.join(work, 'result.json'), JSON.stringify(o, null, 2));
  const local = loadLocal();
  const ffmpeg = process.env.FFMPEG || 'ffmpeg';
  let ff = null;
  let recording = false;
  let loopDone = null;

  try {
    // ---------- 準備：ナレーション・立ち絵 ----------
    const voice = {};
    if (local.voicevox) {
      for (const [k, l] of Object.entries(LINES)) voice[k] = await synth(l[2] || l[1], local.voicevox, cacheDir);
    }
    const sprites = {};
    const zd = local.zundamon;
    if (zd && zd.dir) {
      for (const n of new Set(Object.values(LINES).map((l) => l[3]))) {
        const f = path.join(zd.dir, zd.pattern.replace('{n}', String(n).padStart(3, '0')));
        if (fs.existsSync(f)) sprites[n] = loadSprite(f, zd.height || 430);
      }
    }

    // ゲーム映像（video.local.json の gameVideos）は H.264・音声なしに変換してキャッシュ（Electron で再生できる形式に）
    const gameVideos = {};
    for (const [name, rel] of Object.entries(local.gameVideos || {})) {
      const src = path.resolve(ROOT, rel);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(cacheDir, path.basename(src, path.extname(src)) + '.h264.mp4');
      if (!fs.existsSync(dst) || fs.statSync(dst).mtimeMs < fs.statSync(src).mtimeMs) {
        const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', src, '-an', '-vf', 'fps=30,scale=1920:1080', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dst]);
        if (r.status !== 0) continue;
      }
      gameVideos[name] = require('node:url').pathToFileURL(dst).href;
    }

    const port = 17897;
    await actions.updateSettings({ server: { port }, hostName: P1, autoPost: true });
    await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
    win.webContents.setFrameRate(30);
    actions.newSession({ hostName: P1 });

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

    // ゲームが替わったら配信画面も替える（ゲーム映像があれば流し、なければダミーの描画）
    let lastGame = null;
    engine.on('change', () => {
      const g = engine.data.game;
      if (g === lastGame) return;
      lastGame = g;
      const i = GAMES.indexOf(g);
      if (i < 0) return;
      const src = gameVideos[g] ? `'${gameVideos[g]}'` : `''`;
      const apply = () => sjs(`setScene('${SCENES[i]}'); setPal(${i}); setVideo(${src})`).catch(() => {});
      // ルーレットで決まった時は、ルーレットが止まってから（決着テロップと重なった時はその後）画面を替える
      const rl = engine.data.roulette, lw = engine.data.lastWin;
      if (rl && Date.now() - rl.id < 1000) setTimeout(apply, lw && Date.now() - lw.id < 1000 ? 12500 : 5500); else apply();
    });

    // ---------- 合成 ----------
    let mode = 'stream';
    let capImg = null;
    let pose = null;
    const caption = async (t, s = '', tag = '') => {
      await capWin.webContents.executeJavaScript(`set(${q(t)}, ${q(s)}, ${q(tag)})`);
      await sleep(100);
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
    const blitAlpha = (out, sp, dx, dy) => {
      const { width, height, px, premul } = sp;
      for (let y = 0; y < height; y++) {
        const oy = dy + y;
        if (oy < 0 || oy >= H) continue;
        for (let x = 0; x < width; x++) {
          const s = (y * width + x) * 4, a = px[s + 3];
          if (!a) continue;
          const o = (oy * W + dx + x) * 4, ia = 255 - a;
          for (let c = 0; c < 3; c++) {
            const v = premul ? px[s + c] + (out[o + c] * ia) / 255 : (px[s + c] * a + out[o + c] * ia) / 255;
            out[o + c] = v > 255 ? 255 : v;
          }
        }
      }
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
      const sp = pose != null && sprites[pose];
      if (sp) blitAlpha(out, sp, W - sp.width - 16, H - sp.height);
      return out;
    };

    ff = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', rawFile], { stdio: ['pipe', 'inherit', 'inherit'] });
    const ffExit = once(ff, 'exit');
    let t0 = 0;
    const startRec = () => {
      recording = true;
      t0 = Date.now();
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
        return n;
      })();
    };

    // ナレーション：テロップ・字幕・立ち絵を出し、読み終わるまで待つ Promise を返す
    const clips = [];
    let tag = '';
    const N = async (key, newTag) => {
      const [telop, sub, , n] = LINES[key];
      if (newTag) tag = newTag;
      pose = n;
      await caption(telop, sub, tag);
      const v = voice[key];
      const sec = v ? v.sec : Math.max(2.5, sub.length * 0.11);
      if (v && recording) clips.push({ file: v.file, t: (Date.now() - t0) / 1000 });
      await sleep(sec * 1000 + 350);
    };
    const T = (telop) => caption(telop, '', tag); // ナレーションなしのテロップ

    // わんコメの代わりにプラグインを直接呼ぶ
    const plugin = require(path.join(actions.ocInstall(), 'plugin.js'));
    plugin.init();
    let seq = 0;
    const say = async (name, text, wait = 900) => {
      plugin.subscribe('comments', { comments: [{ service: 'youtube', data: { id: `v${++seq}`, userId: `UC_${Buffer.from(name).toString('hex')}`, name, comment: text, timestamp: String(Date.now()) } }] });
      await sleep(wait);
    };
    const fast = async (list) => { for (const s of list) { actions.result(s); await sleep(450); } };

    await sleep(2500); // オーバーレイの接続を待つ

    // ================= 撮影 =================
    await sjs(`showCard('配信の対戦を、かんたん進行', '視聴者参加型の対戦・協力プレイの順番待ちと告知を<br>まとめて管理する配信者向けツール')`);
    startRec();
    await sleep(600);
    await N('title', 'MatchQueue 使い方');
    await sjs('hideCard()');

    // --- ① 起動時のセットアップ（指定したプレイヤー 10先） ---
    mode = 'app';
    await js('openWizard("start")');
    await sleep(300);
    await N('start', '① セットアップ');
    await cur.click('#wiz [data-wz="new"]');
    await N('genre');
    await cur.click('#wiz [data-genre="versus"]');
    await N('entry');
    await cur.click('#wiz [data-entry="fixed"]');
    let v = N('fixed');
    await sleep(1500);
    await cur.click('#wzP1host');
    await sleep(400);
    await cur.type('#wzP2', P2);
    await cur.type('#wzP2id', 'kijishiro_01');
    await v;
    v = N('game');
    await cur.type('#wzFGame', GAMES[0]);
    await cur.select('#wzFirstTo', '10');
    await v;
    await cur.click('#wzFixed button[type="submit"]');
    v = N('layoutQ');
    await sleep(2500);
    await cur.to('#wiz [data-layout="no"]');
    await v;
    await cur.click('#wiz [data-layout="yes"]');
    await sleep(600);
    await js(`document.querySelector('main').scrollTop = 0`);

    // --- ② 配信レイアウト ---
    v = N('obs', '② 配信レイアウト');
    await cur.to('#ovUrl');
    await v;
    v = N('parts');
    await cur.select('#lySel', 'match');
    await sleep(500);
    await cur.slide('[data-part="games"]', 100, 140);
    await sleep(600);
    await cur.slide('[data-part="games"]', 140, 100);
    await v;
    mode = 'stream';
    await N('stream');

    // --- ③ ゲームの候補 ---
    await view('dash');
    await sleep(300);
    mode = 'app';
    v = N('games', '③ ゲーム切り替え');
    await cur.click('#gbEdit');
    await sleep(300);
    await cur.type('#gdList', GAMES.join('\n'));
    await v;
    v = N('gamesRule');
    await cur.select('#gdEvery', '3');
    await cur.select('#gdOrder', 'mixed');
    await cur.select('#gdCount', 'game');
    await sleep(800);
    await cur.click('#gameForm button[type="submit"]');
    await v;

    // --- ④ 10先：勝敗の記録 → 3 本ごとにゲーム切り替え → ルーレット → 特別ルール → 勝者テロップ ---
    mode = 'split';
    v = N('win', '④ 配信中の操作');
    await sleep(1200);
    for (const s of [1, 2]) { await cur.click(`.winbtns .win.p${s}`); await sleep(1200); }
    await v;
    v = N('third');
    await sleep(1000);
    await cur.click('.winbtns .win.p1'); // OMG の 3 本目 → オラトリオタングラムへ
    await v;
    mode = 'stream';
    await N('next');
    await sleep(1500);
    await T('（早送り：オラトリオタングラム 3 本 → ストリートファイター6 へ）');
    mode = 'split';
    await fast([1, 1, 1]);
    await sleep(1200);
    v = N('st6');
    await fast([1, 2]);
    await v;
    mode = 'stream';
    v = N('roulette');
    await sleep(1500);
    await cur.click('.winbtns .win.p1'); // スト6 の 3 本目 → 一巡したのでルーレット
    await v;
    await sleep(4500);
    mode = 'split';
    v = N('bonus');
    await sleep(2500);
    await cur.click('#qBonus');
    await v;
    await T('（早送り）');
    await fast([1]);
    await sleep(800);
    v = N('mp');
    await sleep(1200);
    await cur.click('.winbtns .win.p1');
    await v;
    mode = 'stream';
    await N('bonusOn');
    await sleep(800);
    mode = 'split';
    v = N('rev');
    await sleep(900);
    await cur.click('.winbtns .win.p2');
    await v;
    mode = 'stream';
    await N('telop');
    await sleep(1500);
    mode = 'app';
    await sleep(600);
    await cur.to('#matchArea [data-act="startNext"], [data-act="startNext"]');
    await N('again');
    await sleep(800);

    // --- ⑤ 途中参加型 ---
    mode = 'app';
    v = N('open', '⑤ 途中参加型');
    await sleep(1500);
    await cur.click('#newSessionHead');
    await sleep(900);
    await cur.click('#wiz [data-genre="versus"]');
    await sleep(700);
    await cur.click('#wiz [data-entry="open"]');
    await v;
    await cur.type('#wzOGame', GAMES[2]);
    await cur.select('#wzTeam', '1');
    await cur.select('#wzMode', 'rotation');
    await cur.select('#wzOFirstTo', '1');
    await sleep(500);
    await cur.click('#wzOpen button[type="submit"]');
    await sleep(800);
    await cur.click('#wiz [data-layout="no"]');
    await N('later');
    await cur.click('#wiz [data-wzclose]');
    clearChat();
    v = N('chat');
    await sleep(600);
    await say('たけのこ隊長', 'こんばんは！', 700);
    await say('たけのこ隊長', '!参加 Takenoko#1234', 700);
    await say('sora_gg', '!参加 SORA-77', 700);
    await say('みけねこ', '!参加 mike_neko', 700);
    await say('Kenji', '!参加 KNJ_99', 700);
    await v;
    v = N('cand');
    await cur.to('#candList');
    await v;
    mode = 'split';
    v = N('openStream');
    await say('ユウ', '!参加 yuu_0', 2500);
    await cur.click('.winbtns .win.p1');
    await v;
    await sleep(800);

    // --- ⑥ 協力プレイ ---
    mode = 'app';
    v = N('coop', '⑥ 協力プレイ');
    await cur.click('#newSessionHead');
    await sleep(800);
    await cur.click('#wiz [data-genre="souls"]');
    await sleep(500);
    await cur.type('#wzCGame', 'エルデンリング');
    await cur.select('#wzParty', '3');
    await sleep(400);
    await cur.click('#wzCoop button[type="submit"]');
    await sleep(700);
    await cur.click('#wiz [data-layout="no"]');
    await sleep(900);
    await cur.click('#wiz [data-wzclose]');
    clearChat();
    await sjs(`setVideo(''); setScene('boss')`);
    await say('褪せ人A', '!参加 ロジェール好き', 400);
    await say('sora_gg', '!参加 SORA', 400);
    await say('みけねこ', '!参加 ねこ騎士', 400);
    await say('Kenji', '!参加 KNJ', 400);
    actions.setTarget('名もなき影の王');
    await v;
    v = N('death');
    await sleep(1500);
    await cur.click('#partyBox .death');
    await v;
    mode = 'stream';
    await sleep(2500);
    mode = 'split';
    v = N('clear');
    await sleep(1000);
    await cur.click('#coopBtns .win.clear');
    await v;
    await sleep(1500);

    // --- おわり ---
    const credit = [local.voicevox && 'ナレーション：VOICEVOX:ずんだもん', local.bgm && '音楽：魔王魂', Object.keys(sprites).length && 'キャラクター：ずんだもん（東北ずん子・ずんだもんプロジェクト）'].filter(Boolean).join('　／　');
    await sjs(`showCard('詳しくは「使い方ガイド」へ', 'github.com/kijitora-no-hito/matchqueue<br>ゲーム別の設定・視聴者への案内文も載っています', ${q(credit)})`);
    mode = 'stream';
    await N('end', 'MatchQueue 使い方');
    await sleep(2500);

    recording = false;
    const frames = await loopDone;
    ff.stdin.end();
    const [code] = await ffExit;
    plugin.destroy();
    if (code !== 0) throw new Error(`ffmpeg (映像) が失敗: ${code}`);
    const dur = frames / FPS;

    // ---------- 音声：BGM（音量一定）＋ナレーション → 音量をそろえて映像に付ける ----------
    const mixWav = path.join(work, 'mix.wav');
    const normWav = path.join(work, 'mix-norm.wav');
    const args = ['-y', '-loglevel', 'error'];
    const fmt = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';
    let filter = '';
    let idx = 0;
    if (local.bgm && fs.existsSync(local.bgm.body)) {
      const hasIntro = local.bgm.intro && fs.existsSync(local.bgm.intro);
      if (hasIntro) args.push('-i', local.bgm.intro);
      args.push('-stream_loop', '-1', '-i', local.bgm.body);
      const g = local.bgm.gain ?? 0.2;
      filter += hasIntro
        ? `[0:a]${fmt}[bi];[1:a]${fmt}[bl];[bi][bl]concat=n=2:v=0:a=1,`
        : `[0:a]${fmt},`;
      filter += `atrim=0:${dur.toFixed(2)},afade=t=in:d=0.3,afade=t=out:st=${Math.max(0, dur - 3).toFixed(2)}:d=3,volume=${g}[bgm];`;
      idx = hasIntro ? 2 : 1;
    } else {
      args.push('-f', 'lavfi', '-t', dur.toFixed(2), '-i', 'anullsrc=r=48000:cl=stereo');
      filter += `[0:a]${fmt}[bgm];`;
      idx = 1;
    }
    clips.forEach((c, i) => {
      args.push('-i', c.file);
      const ms = Math.round(c.t * 1000);
      filter += `[${idx + i}:a]${fmt},adelay=${ms}|${ms}[v${i}];`;
    });
    filter += `[bgm]${clips.map((_, i) => `[v${i}]`).join('')}amix=inputs=${clips.length + 1}:normalize=0:duration=first[out]`;
    args.push('-filter_complex', filter, '-map', '[out]', '-t', dur.toFixed(2), '-c:a', 'pcm_s16le', mixWav);
    let r = spawnSync(ffmpeg, args, { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('ffmpeg (音声) が失敗: ' + r.stderr);
    // 全体の音量を LUFS 目標（既定 -14 = YouTube の基準）に（全体に同じ倍率。山だけリミッター）
    r = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', mixWav, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' });
    const m = [...String(r.stderr).matchAll(/^\s+I:\s+(-?[\d.]+) LUFS/gm)].pop();
    const gain = m ? (local.lufs ?? -14) - Number(m[1]) : 0;
    r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', mixWav, '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.84:level=disabled:attack=5:release=50`, '-ar', '48000', '-c:a', 'pcm_s16le', normWav], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('ffmpeg (音量) が失敗: ' + r.stderr);
    r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', rawFile, '-i', normWav, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', outFile], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('ffmpeg (多重化) が失敗: ' + r.stderr);
    result({ ok: true, file: outFile, seconds: dur, voices: clips.length, bgm: !!local.bgm, sprites: Object.keys(sprites).length, lufsBefore: m ? Number(m[1]) : null });
  } catch (e) {
    recording = false;
    try { await loopDone; } catch {}
    try { ff && ff.stdin.end(); } catch {}
    result({ ok: false, error: String((e && e.stack) || e) });
  }
  app.quit();
};
