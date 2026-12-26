'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '');

// 対戦形式の選択肢（設定キー → 値 → 説明）
const CHOICES = {
  format: {
    el: '#formats',
    items: {
      versus: { name: '対戦', desc: '1対1〜4対4、10対10・12対12 で視聴者と（または視聴者同士で）対戦。', flow: 'A vs B' },
      coop: { name: '協力プレイ', desc: 'あなたのパーティーに視聴者が入って一緒にボス・ミッションに挑む。', flow: 'あなた＋A＋B → ボス撃破 → あなた＋C＋D' },
    },
  },
  'coop.preset': { el: '#presets', items: {} }, // 起動後にゲーム一覧から作る
  'coop.partySize': {
    el: '#partySizes',
    items: {
      2: { name: '2人', desc: 'あなた＋ゲスト1人。', flow: '' },
      3: { name: '3人', desc: 'あなた＋ゲスト2人。', flow: '' },
      4: { name: '4人', desc: 'あなた＋ゲスト3人。', flow: '' },
    },
  },
  'coop.stayPlays': {
    el: '#stayPlays',
    items: {
      1: { name: '1プレイで交代', desc: 'クリアでも全滅でも、1プレイ終わったら列の最後尾へ。', flow: '' },
      2: { name: '2プレイ', desc: '2プレイ続けて参加してから交代。', flow: '' },
      3: { name: '3プレイ', desc: '3プレイ続けて参加してから交代。', flow: '' },
      0: { name: '死亡するまで', desc: '死亡（または辞退）するまで参加し続ける。', flow: '' },
    },
  },
  'coop.refill': {
    el: '#refills',
    items: {
      nextPlay: { name: '次のプレイから補充', desc: 'ボス戦中など途中参加できない場面向け。「今すぐ補充」ボタンでも入れられる。', flow: '' },
      immediate: { name: 'すぐ補充', desc: '列の先頭の人をすぐにパーティーへ呼ぶ。', flow: '' },
    },
  },
  teamSize: {
    el: '#teamSizes',
    items: {
      1: { name: '1対1', desc: '1人ずつ対戦。', flow: 'A vs B' },
      2: { name: '2対2', desc: '列の順に2人ずつチームを組む（1・2番 vs 3・4番）。', flow: 'A・B vs C・D' },
      3: { name: '3対3', desc: '列の順に3人ずつチームを組む（1〜3番 vs 4〜6番）。', flow: 'A・B・C vs D・E・F' },
      4: { name: '4対4', desc: '列の順に4人ずつチームを組む（1〜4番 vs 5〜8番）。', flow: 'A〜D vs E〜H' },
      10: { name: '10対10', desc: 'ボーダーブレイクモード。列の順に10人ずつ（1〜10番 vs 11〜20番）。', flow: '10人 vs 10人' },
      12: { name: '12対12', desc: 'ボーダーブレイクモード。列の順に12人ずつ（1〜12番 vs 13〜24番）。', flow: '12人 vs 12人' },
    },
  },
  mode: {
    el: '#modes',
    items: {
      winner: { name: '勝ち抜き', desc: '勝った側が残り、負けた側は列の最後尾へ。連勝上限に達したら勝った側も交代。', flow: 'A vs B → 勝者 vs C → 勝者 vs D …' },
      rotation: { name: 'ローテーション', desc: '試合が終わったら全員最後尾へ。出番が均等。', flow: 'A vs B → C vs D → A vs B …' },
    },
  },
  hostPlay: {
    el: '#hostPlays',
    items: {
      off: { name: '参加しない', desc: '視聴者同士で対戦。', flow: '' },
      queue: { name: '列に並ぶ', desc: '視聴者と同じく列に並び、順番が来たら出場。ローテーションなら自分も含めて全員に均等に出番が回る。', flow: 'A vs 配信者 → B vs C → A vs 配信者 …' },
      always: { name: '毎試合出る', desc: 'あなたは毎試合出場。ローテーションなら「あなた vs 列の先頭」（2対2 なら あなた＋先頭 vs 次の2人）。', flow: '配信者 vs A → 配信者 vs B …' },
      champion: { name: '勝ち抜きの王者役', desc: '列の先頭から出場し、勝ち続ける限り連勝上限なしで残る。負けたら列の最後尾へ。', flow: '配信者 vs A → 配信者 vs B → （負け）B vs C …' },
    },
  },
};
const MODES = CHOICES.mode.items;
const NUM_KEYS = new Set(['teamSize', 'coop.partySize', 'coop.stayPlays']);
const STATUS = { playing: '対戦中', waiting: '待機', held: '保留', left: '辞退', done: '終了', removed: '除外', active: '—' };
const TAGS = { join: '参加', leave: '辞退', position: '順番', changeId: 'ID' };
const CODE_MSG = {
  join: '追加しました', needId: 'ゲーム内IDを入力してください', dupId: 'そのIDは他の参加者が登録済みです',
  badId: 'ゲーム内IDの形式が正しくありません', full: '待機列が満員です', already: '既に参加中です',
  noName: '名前を入力してください', idChanged: 'IDを変更しました', notJoined: '参加者が見つかりません',
};
const TPL_LABELS = {
  next: '次の対戦（告知）',
  party: '協力パーティー（告知）', join: '参加受付', needId: 'IDなしで参加', already: '参加済み', closed: '受付終了中',
  full: '満員', badId: 'ID 形式エラー', dupId: 'ID 重複', position: '順番確認', notJoined: '未参加',
  leave: '辞退', leaveAfter: '対戦中の辞退', idChanged: 'ID 変更',
  endNotice: '終了予告のお知らせ', endDone: '全試合終了のお知らせ', seriesEnd: '先取制の対戦結果',
  gameSwitch: 'ゲーム切り替え', gameRoulette: 'ゲームルーレット', bonus: '特別ルール発動',
};
const LOG_STATUS = { sent: '送信', failed: '失敗', skipped: '未送信', replaced: '置換' };

let S = null;
let dragKey = null;
let editingKey = null;
let broadcasts = [];

// ---------- 共通 ----------
let toastTimer;
function toast(m) {
  const t = $('#toast');
  t.textContent = m;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

async function act(name, ...args) {
  const r = await window.api.act(name, ...args);
  if (r.error) toast(r.error);
  return r;
}

const P = (k) => S.data.players[k];
const getPath = (o, path) => path.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
function setPath(path, value) {
  const keys = path.split('.');
  const root = {};
  let o = root;
  keys.slice(0, -1).forEach((k) => { o = o[k] = {}; });
  o[keys[keys.length - 1]] = value;
  return root;
}
function isPlaying(k) { const c = S.data.current; return !!c && c.teams.some((t) => t.includes(k)); }
const teamName = (t) => t.map((k) => P(k).name).join('・');
const isCoop = () => S.settings.format === 'coop';
const labels = () => S.coopPresets[S.settings.coop.preset] || Object.values(S.coopPresets)[0];
function statText(p) {
  return isCoop() ? `クリア${p.clears || 0}・死亡${p.deaths || 0}` : `${p.w}勝${p.l}敗`;
}
const teamId = (t) => t.slice().sort().join('+');
function statusOf(k) {
  if (isPlaying(k)) return 'playing';
  if (S.data.queue.includes(k)) return 'waiting';
  return P(k).state;
}
function fillIfIdle(el, v) { if (document.activeElement !== el && el.value !== String(v ?? '')) el.value = v ?? ''; }

// ---------- 描画 ----------
function render() {
  if (!S) return;
  renderHeader();
  renderGamebar();
  if (!dragKey) renderQueue();
  renderMatch();
  renderNext();
  renderBot();
  renderChat();
  if (!editingKey) renderPlayers();
  renderHistory();
  renderModes();
  renderSettings();
  renderYt();
  renderOneComme();
  renderOverlay();
}

function renderOneComme() {
  const o = S.onecomme;
  let st;
  if (o.connected) st = `<span class="ok">● 受信中</span>（最終 ${hhmm(o.lastSeenAt)}・受信 ${o.count} 件${o.pluginVersion ? `・プラグイン v${esc(o.pluginVersion)}` : ''}）`;
  else if (o.installed) st = 'プラグインは入っています。わんコメ側で有効にし、わんコメを起動してください';
  else if (o.oneCommeFound) st = 'プラグイン未インストール';
  else if (o.legacyOnly) st = '<span class="err">古いわんコメ（4.x 以前）です。プラグイン機能はわんコメ 5.2 以降で使えるため、最新版に更新してください</span>';
  else st = 'わんコメが見つかりません（インストールして一度起動してください）';
  $('#ocStatus').innerHTML = st;
  $('#ocInstallBtn').textContent = o.installed ? 'プラグインを入れ直す' : 'わんコメにプラグインを入れる';
}

function renderHeader() {
  const y = S.youtube;
  const pill = $('#ytPill');
  const chatOn = y.chat.state === 'connected';
  const ocOn = S.onecomme.connected;
  pill.className = 'yt-pill' + (chatOn || ocOn ? ' on' : y.authorized ? ' warn' : '');
  pill.querySelector('span').textContent = chatOn ? (ocOn ? 'チャット取得中（YouTube＋わんコメ）' : 'チャット取得中') : ocOn ? 'わんコメ連携中'
    : y.chat.state === 'connecting' ? 'チャット接続中…' : y.authorized ? 'チャット未接続' : 'チャット未接続';
  renderStreamInfo();
  const players = Object.values(S.data.players).filter((p) => p.key !== 'host' && p.state !== 'removed');
  $('#hCount').textContent = players.length;
  $('#hQueue').textContent = S.data.queue.length;
  $('#hMatches').textContent = S.data.history.length;
  $('#hMatchesLabel').textContent = isCoop() ? 'プレイ' : '試合';
  $('#acceptSw').classList.toggle('on', S.settings.accepting);
  $('#qCount').textContent = S.data.queue.length + '人';
  const c = S.settings.commands;
  $('#cmdHint').innerHTML = `参加：<code>${esc(c.join[0])} ゲーム内ID</code><br>辞退：<code>${esc(c.leave[0])}</code>　順番：<code>${esc(c.position[0])}</code>　ID修正：<code>${esc(c.changeId[0])} 新ID</code>`
    + (S.settings.accepting ? '' : '<br><span class="err">現在は受付を締め切っています</span>');
}

// ヘッダーの配信情報（ゲーム名・タイトル）
function renderStreamInfo() {
  const d = S.data;
  const title = d.title || S.youtube.chat.title || '';
  $('#siGame').textContent = d.game ? `🎮 ${d.game}` : '🎮 ゲーム名を設定';
  $('#streamInfoBtn').classList.toggle('unset', !d.game);
  $('#siTitle').textContent = title;
  $('#siTitle').hidden = !title;
  $('#setGame').textContent = d.game || '（未設定）';
  $('#setTitle').textContent = d.title || '（未設定）';
}

// 進行画面のゲーム切り替えバー（候補・残り試合数・ルーレット）
let lastRouletteId;
function gameUnit() {
  if (isCoop()) return 'プレイ';
  return S.settings.firstTo > 1 && S.settings.games.count !== 'match' ? '本' : '試合';
}
function renderGamebar() {
  const g = S.settings.games;
  const cur = S.data.game;
  const unit = gameUnit();
  const has = g.list.length > 0;
  $('#gamebar').classList.toggle('empty', !has);
  $('#gbNow').innerHTML = has ? 'ゲーム' : `🎮 ${cur ? `<b>${esc(cur)}</b>　` : ''}<span class="mute">使うゲームの候補を登録すると、数試合ごとの切り替えやルーレットができます</span>`;
  $('#gbChips').innerHTML = g.list.map((x) => `<button class="gchip${x === cur ? ' on' : ''}" data-act="pickGame" data-args="${esc(JSON.stringify([x]))}" title="このゲームに切り替える">${esc(x)}</button>`).join('');
  const left = S.gameLeft;
  $('#gbLeft').textContent = left == null ? (has ? '手動切り替え' : '')
    : `あと ${left} ${unit}で${g.order === 'random' || (g.order === 'mixed' && g.list.every((x) => (S.data.playedGames || []).includes(x) || x === S.data.game)) ? 'ルーレット' : '次のゲーム'}`;
  $('#gbNext').hidden = g.list.length < 2;
  $('#gbSpin').hidden = g.list.length < 2;
  $('#gbEdit').textContent = has ? '候補を編集' : '＋ 候補を登録';
  $('#setGames').textContent = has ? `${g.list.join('、')}（${g.every ? `${g.every}${unit}ごと・${{ random: 'ルーレット', mixed: '一巡は順番→ルーレット' }[g.order] || '順番'}` : '手動'}）` : '（未登録）';
  const rl = S.data.roulette;
  if (lastRouletteId === undefined) lastRouletteId = rl ? rl.id : null;
  else if (rl && rl.id !== lastRouletteId) { lastRouletteId = rl.id; playRoulette(rl); }
  const w = S.data.lastWin;
  if (lastWinId === undefined) lastWinId = w ? w.id : null;
  else if (w && w.id !== lastWinId) { lastWinId = w.id; showWinTelop(w); }
}

// 先取制の決着テロップ「勝者〇〇！！」（配信画面と同じものを進行画面にも数秒出す）
let lastWinId;
let winTimer;
function showWinTelop(w) {
  const box = $('#winTelop');
  clearTimeout(winTimer);
  $('#wlName').className = 'wl ' + (w.side === 0 ? 'p1' : 'p2');
  $('#wlName').textContent = `勝者 ${w.name}！！`;
  $('#wlSub').textContent = `${w.score[0]} - ${w.score[1]}（${w.firstTo}先）${w.bonus ? ' 特別ルールで大逆転！' : ''}`;
  box.hidden = true; void box.offsetWidth; box.hidden = false;
  winUntil = Date.now() + 4000;
  winTimer = setTimeout(() => { box.hidden = true; }, 4000);
}
let winUntil = 0;
$('#winTelop').addEventListener('click', () => { clearTimeout(winTimer); $('#winTelop').hidden = true; });

// ルーレット演出：候補を高速で回して、だんだん遅くして決まったゲームで止める
let rouletteTimer;
function playRoulette(rl) {
  // 決着テロップと同時に来たら、テロップが消えてから回す
  clearTimeout(rouletteTimer);
  rouletteTimer = setTimeout(function wait() {
    const left = winUntil - Date.now();
    if (left > 0) { rouletteTimer = setTimeout(wait, left); return; }
    spinRoulette(rl);
  }, 0);
}
function spinRoulette(rl) {
  const box = $('#roulette');
  const list = rl.list.length ? rl.list : [rl.pick];
  clearTimeout(rouletteTimer);
  box.hidden = false;
  box.classList.remove('done');
  $('#rSub').textContent = '';
  const steps = 22;
  let i = Math.floor(Math.random() * list.length);
  let n = 0;
  const tick = () => {
    n++;
    if (n >= steps) {
      $('#rName').textContent = rl.pick;
      $('#rSub').textContent = '次のゲームに決定！';
      box.classList.add('done');
      rouletteTimer = setTimeout(() => { box.hidden = true; }, 2600);
      return;
    }
    i = (i + 1) % list.length;
    $('#rName').textContent = list[i];
    rouletteTimer = setTimeout(tick, 45 + n * n * 0.55);
  };
  tick();
}
$('#roulette').addEventListener('click', () => { clearTimeout(rouletteTimer); $('#roulette').hidden = true; });

function renderQueue() {
  const q = S.data.queue;
  $('#queue').innerHTML = q.length ? q.map((k, i) => {
    const p = P(k);
    return `<li draggable="true" data-key="${esc(k)}"><span class="n">${i + 1}</span>
      <div class="who"><div>${esc(p.name)} ${p.member ? '<span class="tag mem">メンバー</span>' : ''}${k === 'host' ? '<span class="tag bot">あなた</span>' : ''}</div>
      <div class="small mute">${k === 'host' ? '' : esc(p.gameId) + '・'}${statText(p)}</div></div>
      <button class="x" title="保留にする" data-act="hold" data-args="${esc(JSON.stringify([k]))}">✕</button></li>`;
  }).join('') : '<li class="empty">待機中の参加者はいません</li>';
}

function sideHtml(team, cls) {
  const d = S.data;
  const st = S.settings.mode === 'winner' && d.champ === teamId(team) && d.streak > 0 ? `<span class="streak">${d.streak}連勝中</span>` : '';
  const many = team.length >= 5;
  const mems = team.map((k) => {
    const p = P(k);
    return `<div class="mem"><div class="nm">${esc(p.name)}</div>
      ${p.gameId ? `<div class="ign" title="ゲーム内ID（ダブルクリックで選択）">${esc(p.gameId)}</div>` : ''}
      <div class="rec">この配信 ${p.w}勝 ${p.l}敗</div>
      ${p.leaveAfter ? '<div class="leaving">この試合の後に抜けます</div>' : ''}
      ${k === 'host' ? '' : `<div class="memact"><button class="btn" data-act="absent" data-args="${esc(JSON.stringify([k]))}" title="保留にして列の先頭の人と交代">${many ? '交代' : '不在 → 交代'}</button></div>`}</div>`;
  }).join('');
  const size = many ? ' many' : team.length >= 3 ? ' trio' : team.length > 1 ? ' duo' : '';
  return `<div class="side ${cls}${size}">${st}${mems}</div>`;
}

function finishedHtml() {
  const unit = S.end.unit;
  return `<div class="emptymatch"><b style="font-size:18px;color:var(--text)">予定の${unit}はすべて終了しました 🎉</b><br>お疲れさまでした！
    <br><button class="btn" data-act="clearEndPlan">終了予告を取り消して続ける</button>
    ${S.canUndo ? '<button class="btn" data-act="undo">↶ 直前の結果を取り消し</button>' : ''}</div>`;
}

const ruleName = (n) => (n > 1 ? `${n}先` : '1本勝負');
// 特別ルールの 1 本は pts[i] 点
function scoreOf(games, pts) {
  const sc = [0, 0];
  (games || []).forEach((x, i) => { sc[x] += (pts && pts[i]) || 1; });
  return sc;
}
// 30000000 → 3000万
function fmtPts(n) {
  n = Math.round(Number(n) || 0);
  if (n < 10000) return String(n);
  return `${Math.floor(n / 10000)}万${n % 10000 || ''}`;
}
// 各試合の結果（1本目・2本目…）を勝った側の色で並べる。特別ルールの 1 本は ★
function gamesHtml(games, names, pts) {
  if (!games || !games.length) return '';
  return `<ol class="games">${games.map((w, i) => {
    const b = pts && pts[i] > 1;
    return `<li class="${w === 0 ? 'p1' : 'p2'}${b ? ' bonus' : ''}" title="${i + 1}本目：${esc(names[w])} の勝ち${b ? `（特別ルール ${fmtPts(pts[i])}ポイント）` : ''}">${b ? '★' : i + 1}</li>`;
  }).join('')}</ol>`;
}
// 直前の対戦の結果（次の対戦が始まっても残しておく）
function lastResultHtml() {
  const h = S.data.history.find((x) => x.type !== 'coop');
  if (!h) return '';
  const names = h.names.map((t) => t.join('・'));
  const sc = (h.score || (h.winSide === 0 ? [1, 0] : [0, 1])).map(fmtPts);
  const ft = (h.firstTo || 1) > 1;
  return `<div class="lastres"><div class="lrhead"><span class="tag">直前の結果</span><span class="small mute">第${h.no}試合${ft ? `・${h.firstTo}先` : ''}・${hhmm(h.endedAt)}</span></div>
    <div class="lrline"><span class="${h.winSide === 0 ? 'wcol' : ''}">${esc(names[0])}</span><b>${sc[0]} - ${sc[1]}</b><span class="${h.winSide === 1 ? 'wcol' : ''}">${esc(names[1])}</span>
    <span class="small mute">→ ${esc(names[h.winSide])} の勝ち</span></div>
    ${ft ? gamesHtml(h.games, names, h.pts) : ''}</div>`;
}

function slotsNeeded() { return S.settings.teamSize * 2 - (S.settings.hostPlay === 'always' ? 1 : 0); }

function renderParty() {
  const party = S.data.party;
  const lb = labels();
  const size = S.settings.coop.partySize;
  const stay = S.settings.coop.stayPlays;
  $('#coopHead').innerHTML = `<span class="tag bot">NOW</span><span class="no">第 ${party ? party.no : '-'} プレイ</span><span class="tag mode">協力・${esc(lb.name)}・${size}人</span>`;
  $('#targetLabel').textContent = lb.target;
  fillIfIdle($('#targetInput'), party ? party.target : '');
  $('#targetInput').disabled = !party;
  if (!party) {
    $('#partyBox').style.gridTemplateColumns = '1fr';
    $('#partyBox').innerHTML = S.end && S.end.finished ? finishedHtml() : '';
    $('#coopBtns').innerHTML = '';
    $('#deadLine').textContent = '';
    return;
  }

  const card = (k) => {
    const p = P(k);
    if (k === 'host') return `<div class="pcard host"><div class="nm">${esc(p.name)}</div><div class="rec">ホスト・${statText(p)}</div></div>`;
    const plays = stay > 1 ? `・${(party.stays[k] || 0) + 1}/${stay}プレイ目` : '';
    return `<div class="pcard"><div class="nm">${esc(p.name)}</div>
      <div class="ign" title="ゲーム内ID（ダブルクリックで選択）">${esc(p.gameId)}</div>
      <div class="rec">${statText(p)}${plays}</div>
      ${p.leaveAfter ? '<div class="leaving">このプレイの後に抜けます</div>' : ''}
      <div class="acts"><button class="btn death" data-act="coopDeath" data-args="${esc(JSON.stringify([k]))}">${esc(lb.death)}</button>
      <button class="btn" data-act="absent" data-args="${esc(JSON.stringify([k]))}" title="保留にして列の先頭の人と交代">不在 → 交代</button></div></div>`;
  };
  const open = size - 1 - party.guests.length;
  const empties = Array.from({ length: Math.max(0, open) }, (_, i) => {
    const reserved = i < party.reserved;
    return `<div class="pcard empty">空き<div class="small">${reserved ? '次のプレイから補充' : '参加者待ち'}</div>
      ${reserved && S.data.queue.length ? '<button class="btn sm" data-act="coopRefill" style="margin-top:8px">今すぐ補充</button>' : ''}</div>`;
  });
  $('#partyBox').style.gridTemplateColumns = `repeat(${size}, minmax(0, 1fr))`;
  $('#partyBox').innerHTML = ['host', ...party.guests].map(card).join('') + empties.join('');
  $('#deadLine').textContent = party.dead.length ? `このプレイで${lb.death}：${party.dead.map((k) => P(k).name).join('、')}` : '';
  $('#coopBtns').innerHTML = `<button class="win clear" data-act="coopEnd" data-args='["clear"]'>✔ ${esc(lb.clear)}<kbd>1</kbd></button>
    <button class="win wipe" data-act="coopEnd" data-args='["wipe"]'>✖ ${esc(lb.wipe)}<kbd>2</kbd></button>`;
  $('#coopUndo').disabled = !S.canUndo;
}

function renderMatch() {
  const coop = isCoop();
  $('#qVersus').hidden = coop;
  $('#qCoop').hidden = !coop;
  $('#match').hidden = coop;
  $('#coopView').hidden = !coop;
  const sel = $('#presetSelect');
  if (sel.options.length !== Object.keys(S.coopPresets).length) {
    sel.innerHTML = Object.entries(S.coopPresets).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');
  }
  if (coop) { renderParty(); return; }
  const c = S.data.current;
  const hp = S.settings.hostPlay;
  $('#hostJoinBtn').hidden = !((hp === 'queue' || hp === 'champion') && !isPlaying('host') && !S.data.queue.includes('host'));
  if (!c && S.end && S.end.finished) {
    $('#match').innerHTML = finishedHtml() + lastResultHtml();
    return;
  }
  if (!c) {
    const needed = slotsNeeded();
    const can = S.data.queue.length >= needed;
    const fixedDone = S.data.entry === 'fixed' && S.data.history.length > 0;
    $('#match').innerHTML = fixedDone && can
      ? `<div class="emptymatch">対戦が終わりました。もう一度やる時は下のボタンで同じ 2 人の対戦を組みます。
      <br><button class="btn primary" data-act="startNext">同じ 2 人でもう一度</button>
      ${S.canUndo ? '<br><button class="btn" data-act="undo">↶ 直前の結果を取り消し</button>' : ''}</div>${lastResultHtml()}`
      : `<div class="emptymatch">${can ? '対戦を組めます。' :`対戦できる参加者が足りません（あと ${needed - S.data.queue.length} 人）。<br>チャットの参加表明を待っています…`}
      ${can ? '<br><button class="btn primary" data-act="startNext">次の対戦を組む</button>' : ''}
      ${S.canUndo ? '<br><button class="btn" data-act="undo">↶ 直前の操作を取り消し</button>' : ''}</div>${lastResultHtml()}`;
    return;
  }
  const [a, b] = c.teams;
  const n = a.length;
  const ft = S.settings.firstTo > 1;
  const sc = scoreOf(c.games, c.pts).map(fmtPts);
  const mid = ft ? `<div class="vsmark score">${sc[0]}<span>-</span>${sc[1]}<small>${S.settings.firstTo}先</small></div>` : '<div class="vsmark">VS</div>';
  const bn = S.settings.bonus;
  let bonusRow = '';
  if (ft && bn.enabled) {
    if (c.bonus) {
      bonusRow = `<div class="bonusrow on"><div class="bonusflash">${esc(bn.text.split("{points}").join(fmtPts(c.bonus)))}</div>
        <button class="btn sm" data-act="clearBonus">特別ルールをやめる</button></div>`;
    } else if (S.bonusHint) {
      bonusRow = `<div class="bonusrow hint"><span>🔥 マッチポイント！（${S.bonusHint.gap}点差）</span>
        <button class="btn sm primary" data-act="setBonus">🎁 特別ルールを発動（${esc(fmtPts(bn.points))}ポイント）</button></div>`;
    } else {
      bonusRow = `<div class="bonusrow"><button class="btn sm" data-act="setBonus" title="次の 1 本だけ ${esc(fmtPts(bn.points))} ポイントにします">🎁 特別ルール</button>
        <span class="small mute">${bn.auto ? `点差 ${bn.gap} 以上のマッチポイントで自動発動` : 'ボタンで発動'}</span></div>`;
    }
  }
  $('#match').innerHTML = `<div class="mhead"><span class="tag bot">NOW</span><span class="no">第 ${c.no} 試合${ft ? `・${(c.games || []).length + 1}本目` : ''}</span><span class="tag mode">${n}対${n}・${MODES[S.settings.mode].name}${ft ? `・${S.settings.firstTo}先` : ''}</span></div>
    <div class="vs">${sideHtml(a, 'p1')}${mid}${sideHtml(b, 'p2')}</div>
    ${bonusRow}
    ${ft ? `<div class="gamesrow">${gamesHtml(c.games, [teamName(a), teamName(b)], c.pts) || '<span class="small mute">1本ごとに勝った側のボタンを押してください。どちらかが ' + S.settings.firstTo + ' 本取ると対戦終了です</span>'}</div>` : ''}
    <div class="winbtns"><button class="win p1" data-act="result" data-args="[1]">◀ ${n > 2 ? '左チーム' : esc(teamName(a))} の勝ち<kbd>1</kbd></button><div></div>
    <button class="win p2" data-act="result" data-args="[2]">${n > 2 ? '右チーム' : esc(teamName(b))} の勝ち ▶<kbd>2</kbd></button></div>
    <div class="subacts">
      <button class="btn" data-act="undo" ${S.canUndo ? '' : 'disabled'}>↶ 直前の結果を取り消し</button>
      <button class="btn" data-act="cancelMatch">対戦を取りやめ（全員を列の先頭へ）</button>
    </div>${lastResultHtml()}`;
}

function renderEndControls() {
  const end = S.end;
  const unit = isCoop() ? 'プレイ' : '試合';
  $('#endUnit').textContent = unit;
  $('#endSet').textContent = end ? '変更' : '予告する';
  $('#endClear').hidden = !end;
  if (end && document.activeElement !== $('#endN')) $('#endN').value = Math.max(1, end.remaining);
  const pill = $('#endPill');
  pill.hidden = !end;
  if (end) {
    pill.classList.toggle('done', end.finished);
    pill.textContent = end.finished ? `予定の${unit}はすべて終了` : end.last ? `ラスト${unit}` : `終了予告：あと ${end.remaining} ${unit}`;
  }
}

// 終了予告中：終わりまでの予定を一覧で出す
function renderSchedule() {
  const end = S.end, sc = S.schedule;
  const unit = end.unit;
  $('#nextTitle').textContent = end.finished ? '終了までの予定' : `終了までの予定（あと ${end.remaining} ${unit}）`;
  const rows = sc.rows.map((r) => {
    const cls = [r.now ? 'now' : '', r.no === end.endAt ? 'last' : ''].join(' ');
    const badge = r.now ? '<span class="tag bot">NOW</span>' : r.no === end.endAt ? `<span class="tag leave">ラスト</span>` : '';
    const body = 'members' in r
      ? `${esc(r.members || '（配信者のみ）')}${r.open > 0 ? `<span>＋空き ${r.open}</span>` : ''}`
      : `${esc(r.a)}<span>vs</span>${esc(r.b)}`;
    return `<li class="${cls}"><span class="no">第${r.no}${unit}</span><span class="pair">${body}</span>${badge}</li>`;
  }).join('');
  if (end.finished) {
    $('#next').innerHTML = `<div style="grid-column:1/-1" class="schednote warn">予定の${unit}はすべて終わりました。続ける時は「取り消す」を押してください。</div>`;
    return;
  }
  const notes = [];
  if (sc.short) notes.push(`<div class="schednote warn">待機中の人数が足りないため、予定の${unit}数まで埋まっていません（参加受付は締め切り中）。</div>`);
  if (sc.leftover.length) notes.push(`<div class="schednote">今回は回りきらない人：${esc(sc.leftover.join('、'))}</div>`);
  if (sc.note) notes.push(`<div class="schednote">※ ${esc(sc.note)}</div>`);
  $('#next').innerHTML = `<div style="grid-column:1/-1"><ul class="sched">${rows}</ul>${notes.join('')}</div>`;
}

function renderNext() {
  const pv = S.preview;
  renderEndControls();
  if (S.end) { renderSchedule(); return; }
  $('#nextTitle').textContent = isCoop() ? 'この先のパーティー' : 'この先の対戦';
  if (!pv) { $('#next').innerHTML = '<div class="mute small">—</div>'; return; }
  const pair = (x) => ('text' in x ? (x.text ? esc(x.text) : '<span>—</span>') : x.a && x.b ? `${esc(x.a)}<span>vs</span>${esc(x.b)}` : x.b || x.a ? `${esc(x.a || x.b)}<span>vs</span>募集中` : '<span>—</span>');
  $('#next').innerHTML = pv.items.map((x) => `<div class="nextcard"><div class="lbl">${x.label}</div><div class="pair">${pair(x)}</div></div>`).join('')
    + (pv.note ? `<div class="note">${esc(pv.note)}</div>` : '');
}

const CAND_KIND = { announce: '告知', reply: '返信', info: 'お知らせ' };

// 通知音（音声ファイルを使わず Web Audio で「ピンポン」と鳴らす）
let audioCtx = null;
function chime() {
  window.chimeCount = (window.chimeCount || 0) + 1; // 動作確認用（scripts/smoke.js）
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const vol = Math.max(0, Math.min(1, Number(S.settings.sound.volume) || 0.5)) * 0.4;
    [[880, 0], [1320, 0.13]].forEach(([freq, delay]) => {
      const t = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(vol, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + 0.4);
    });
  } catch { /* 音が出せない環境では何もしない */ }
}

// 新しい投稿候補が増えたら鳴らす（起動直後の既存分では鳴らさない）
let lastCandId = null;
function checkNewCandidates() {
  const maxId = S.candidates.reduce((m, c) => Math.max(m, c.id), 0);
  if (lastCandId !== null && maxId > lastCandId && !S.canPost && S.settings.sound.candidate) chime();
  lastCandId = Math.max(lastCandId || 0, maxId);
}

function renderBot() {
  checkNewCandidates();
  const canPost = S.canPost;
  $$('[data-autopost]').forEach((cb) => { cb.checked = S.settings.autoPost; });
  $('#candTitle').textContent = `投稿候補${S.candidates.length ? `（${S.candidates.length}）` : ''}`;
  $('#apiPost').hidden = !canPost;
  $('#copyPost').hidden = canPost;
  if (!canPost) {
    $('#candList').innerHTML = S.candidates.length
      ? S.candidates.slice().reverse().map((c) => `<li class="${c.copied ? 'copied' : ''}">
          <span class="tag ${{ announce: 'bot', info: 'leave' }[c.kind] || 'join'}">${CAND_KIND[c.kind] || c.kind}</span>
          <span class="ct">${esc(c.text)}</span>
          <button class="btn sm${c.copied ? '' : ' primary'}" data-act="copyCandidate" data-args="[${c.id}]">${c.copied ? 'もう一度コピー' : 'コピー'}</button>
          <button class="x" title="候補から消す" data-act="removeCandidate" data-args="[${c.id}]">✕</button></li>`).join('')
      : '<li class="empty">投稿候補はありません。対戦が決まったり受付の返信が出ると、ここに並びます。</li>';
    return;
  }
  $('#botPrev').textContent = S.announceText || '対戦が決まると、ここに告知文が表示されます。';
  $('#botInfo').textContent = (S.settings.autoPost ? '対戦が決まると自動で投稿します' : '手動投稿モード') + (S.botPending ? `・送信待ち ${S.botPending} 件` : '');
  $('#botLog').innerHTML = S.botLog.slice(0, 6).map((l) => `<li title="${esc(l.note || l.text)}"><span>${hhmm(l.at)}</span><span class="s-${l.status}">${LOG_STATUS[l.status] || l.status}</span><span>${esc(l.text)}</span></li>`).join('');
}

let chatLastId = -1;
// 自分で上にスクロールしていない限り、最新のチャットに追従する
let chatStick = true;
$('#chatBox').addEventListener('scroll', () => {
  const box = $('#chatBox');
  chatStick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
});
new ResizeObserver(() => { if (chatStick) $('#chatBox').scrollTop = $('#chatBox').scrollHeight; }).observe($('#chatBox'));
function renderChat() {
  const box = $('#chatBox');
  const stick = chatStick;
  const y = S.youtube.chat;
  $('#chatInfo').textContent = S.onecomme.connected && y.state !== 'connected' ? 'わんコメから受信中'
    : { idle: '未接続', connecting: '接続中…', connected: 'コマンド検出中', ended: '配信終了', error: 'エラー' }[y.state] || y.state;
  const lastId = S.chat.length ? S.chat[S.chat.length - 1].id : 0;
  if (lastId === chatLastId) return;
  chatLastId = lastId;
  $('#chat').innerHTML = S.chat.length ? S.chat.map((m) => {
    const tg = m.kind === 'bot' ? '<span class="tag bot">BOT</span>' : m.tag ? `<span class="tag ${m.tag}">${TAGS[m.tag] || m.tag}</span>` : '';
    return `<div class="msg ${m.kind}"><span class="u">${esc(m.name)}</span>${esc(m.text)}${tg}${m.test ? '<span class="tag test">テスト</span>' : ''}</div>`;
  }).join('') : '<div class="chatempty">チャットに接続すると、ここにコメントが流れます。下の欄からコマンドのテストもできます。</div>';
  if (stick) box.scrollTop = box.scrollHeight;
}

function renderPlayers() {
  const rows = Object.values(S.data.players).filter((p) => p.key !== 'host').sort((a, b) => a.joinedAt.localeCompare(b.joinedAt)).map((p) => {
    const st = statusOf(p.key);
    const label = st === 'waiting' ? `待機 ${S.data.queue.indexOf(p.key) + 1}` : STATUS[st] || st;
    const a = (name, text) => `<button class="btn sm" data-act="${name}" data-args="${esc(JSON.stringify([p.key]))}">${text}</button>`;
    let ops = '';
    if (st === 'waiting') ops = a('moveTop', '先頭へ') + ' ' + a('hold', '保留') + ' ' + a('remove', '除外');
    else if (st !== 'playing') ops = a('resume', '列に戻す');
    return `<tr><td>${esc(p.name)} ${p.member ? '<span class="tag mem">メンバー</span>' : ''}${p.key.startsWith('manual:') ? ' <span class="tag">手動</span>' : ''}</td>
      <td class="id" data-edit="${esc(p.key)}" title="クリックで修正">${esc(p.gameId)}</td>
      <td><span class="st ${st}">${label}</span></td><td>${p.w}勝 ${p.l}敗</td><td>${p.clears || 0} / ${p.wipes || 0} / ${p.deaths || 0}</td><td class="mute">${hhmm(p.joinedAt)}</td><td>${ops}</td></tr>`;
  }).join('');
  $('#ptable').innerHTML = `<thead><tr><th>表示名</th><th>ゲーム内ID</th><th>状態</th><th>対戦</th><th title="クリア / 全滅 / 死亡">協力（クリア/全滅/死亡）</th><th>参加</th><th>操作</th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="mute">まだ参加者はいません</td></tr>'}</tbody>`;
}

function renderHistory() {
  const d = S.data;
  $('#sessionInfo').textContent = `この配信：${d.game ? `${d.game}・` : ''}${d.title ? `${d.title}・` : ''}${new Date(d.startedAt).toLocaleString('ja-JP')} 開始・全 ${d.history.length} 件`;
  const withIds = (names, ids) => names.map((nm, j) => `${esc(nm)}${ids[j] ? ` <span class="mute small">${esc(ids[j])}</span>` : ''}`).join('・');
  const method = (h) => `<span class="tag">${h.method === 'manual' ? '手動' : esc(h.method)}</span>`;
  const row = (h) => {
    if (h.type === 'coop') {
      const lb = S.coopPresets[h.preset] || labels();
      const dead = h.deaths.length ? `<div class="small err">${esc(lb.death)}：${esc(h.deaths.join('、'))}</div>` : '';
      return `<tr><td>${h.no}</td><td>${withIds(h.names, h.ids)}${h.target ? ` <span class="tag">${esc(h.target)}</span>` : ''}${dead}</td>
        <td class="${h.result === 'clear' ? 'wcol' : 'err'}">${esc(h.result === 'clear' ? lb.clear : lb.wipe)}</td><td class="mute">協力・${h.names.length}人</td><td class="mute">${hhmm(h.endedAt)}</td><td>${method(h)}</td></tr>`;
    }
    const n = h.names[0].length;
    const ft = (h.firstTo || 1) > 1;
    return `<tr><td>${h.no}</td><td>${withIds(h.names[0], h.ids[0])} <span class="mute">vs</span> ${withIds(h.names[1], h.ids[1])}${h.game ? ` <span class="tag">${esc(h.game)}</span>` : ''}${ft ? gamesHtml(h.games, h.names.map((t) => t.join('・')), h.pts) : ''}</td>
      <td class="wcol">${esc(h.names[h.winSide].join('・'))}${ft ? `<div class="small">${fmtPts(h.score[0])} - ${fmtPts(h.score[1])}（${h.firstTo}先）</div>` : ''}</td><td class="mute">${n}対${n}・${MODES[h.mode] ? MODES[h.mode].name : esc(h.mode)}${ft ? `・${h.firstTo}先` : ''}</td><td class="mute">${hhmm(h.endedAt)}</td><td>${method(h)}</td></tr>`;
  };
  $('#htable').innerHTML = `<thead><tr><th>#</th><th>対戦・パーティー</th><th>結果</th><th>形式</th><th>終了</th><th>判定</th></tr></thead><tbody>`
    + (d.history.map(row).join('') || '<tr><td colspan="6" class="mute">まだ記録はありません</td></tr>') + '</tbody>';
}

function renderModes() {
  CHOICES['coop.preset'].items = Object.fromEntries(Object.entries(S.coopPresets).map(([k, v]) => [k, {
    name: v.name, desc: `既定 ${v.partySize}人`, flow: `${v.clear} / ${v.wipe} / ${v.death}`,
  }]));
  $('#versusOpts').hidden = isCoop();
  $('#coopOpts').hidden = !isCoop();
  for (const [key, c] of Object.entries(CHOICES)) {
    const cur = String(getPath(S.settings, key));
    $(c.el).innerHTML = Object.entries(c.items).map(([v, m]) => `<button class="modecard ${v === cur ? 'sel' : ''}" data-choose="${key}" data-value="${v}">
      <b>${m.name}</b><p>${m.desc}</p>${m.flow ? `<div class="flow">${m.flow}</div>` : ''}</button>`).join('');
  }
}

function renderSettings() {
  $$('[data-set]').forEach((el) => {
    const v = getPath(S.settings, el.dataset.set);
    if (el.type === 'checkbox') el.checked = !!v;
    else fillIfIdle(el, Array.isArray(v) ? v.join(', ') : String(v));
  });
  fillIfIdle($('#ytMinPoll'), String(S.youtube.minPollSec));
  $('#qBonus').hidden = S.settings.firstTo < 2;
  $('#bonusPtsView').textContent = `＝ ${fmtPts(S.settings.bonus.points)}ポイント`;
}

function renderYt() {
  const y = S.youtube;
  fillIfIdle($('#ytClientId'), y.clientId);
  $('#ytAccount').textContent = y.authorized ? `● ${y.channel ? y.channel.title : 'ログイン済み'}` : y.waitingAuth ? 'ブラウザで Google にログインしてください…' : y.configured ? '未ログイン' : 'クライアント ID が未設定です';
  $('#ytLoginBtn').disabled = !y.configured;
  $('#ytLoginBtn').textContent = y.authorized ? '再ログイン' : 'Google でログイン';
  $('#ytLogoutBtn').hidden = !y.authorized;
  $$('#ytStreamBox button, #ytStreamBox input, #ytStreamBox select').forEach((el) => { el.disabled = !y.authorized; });
  const c = y.chat;
  const st = { idle: '未接続', connecting: '接続中…', connected: `取得中${c.pollMs ? `（約 ${Math.round(c.pollMs / 1000)} 秒ごと）` : ''}`, ended: '配信が終了しました', error: 'エラー' }[c.state] || c.state;
  $('#ytChatStatus').innerHTML = `${esc(st)}${c.title ? ` ／ ${esc(c.title)}` : ''}${c.error ? `<br><span class="err small">${esc(c.error)}</span>` : ''}`;
  $('#quotaBar').style.width = Math.min(100, (y.quota / 10000) * 100) + '%';
  $('#quotaText').textContent = `${y.quota.toLocaleString()} / 10,000`;
}

let frameSrc = null;
let lyKey = ''; // 配置を調整中の要素
function renderOverlay() {
  const url = S.server.url ? `${S.server.url}/overlay` : '';
  $('#ovUrl').value = url || '（サーバ停止中）';
  $('#serverErr').textContent = S.server.error || '';
  // プレビューは編集モード（ドラッグ・ホイールで調整できる）で開く
  if (url && frameSrc !== url) { frameSrc = url; $('#ovFrame').src = `${url}?edit=1`; }
  $$('[data-ov]').forEach((cb) => { cb.checked = !!S.settings.overlay[cb.dataset.ov]; });
  $('#alphaVal').textContent = `${Math.round(S.settings.overlay.style.panelAlpha * 100)}%`;
  renderLayoutPanel();
}

function renderLayoutPanel() {
  $('#lySel').value = lyKey;
  $('#lyControls').hidden = !lyKey;
  if (!lyKey) return;
  const l = S.settings.overlay.layout[lyKey];
  fillIfIdle($('#lyScale'), String(Math.round(l.scale * 100)));
  $('#lyScaleVal').textContent = `${Math.round(l.scale * 100)}%`;
  fillIfIdle($('#lyX'), String(l.x));
  fillIfIdle($('#lyY'), String(l.y));
  $('#lyParts').hidden = lyKey !== 'match';
  const parts = S.settings.overlay.parts || {};
  $$('[data-part]').forEach((el) => {
    const v = Math.round((parts[el.dataset.part] || 1) * 100);
    fillIfIdle(el, String(v));
    $(`[data-partval="${el.dataset.part}"]`).textContent = `${v}%`;
  });
}
$$('[data-part]').forEach((el) => el.addEventListener('input', () => {
  $(`[data-partval="${el.dataset.part}"]`).textContent = `${el.value}%`;
  act('updateSettings', { overlay: { parts: { [el.dataset.part]: Number(el.value) / 100 } } });
}));

function selectLayout(key, fromFrame) {
  lyKey = key || '';
  if (!fromFrame) $('#ovFrame').contentWindow.postMessage({ type: 'select', key: lyKey || null }, '*');
  renderLayoutPanel();
}

const setLayout = (key, patch) => act('updateSettings', { overlay: { layout: { [key]: patch } } });

// プレビュー（オーバーレイの編集モード）からの通知
window.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.source !== 'matchqueue-overlay' || !/^http:\/\/127\.0\.0\.1:\d+$/.test(e.origin)) return;
  if (d.type === 'select') selectLayout(d.key, true);
  if (d.type === 'layout' && S.settings.overlay.layout[d.key]) {
    const patch = {};
    if (d.x !== undefined) { patch.x = d.x; patch.y = d.y; }
    if (d.scale !== undefined) patch.scale = d.scale;
    selectLayout(d.key, true);
    setLayout(d.key, patch);
  }
});
$('#lySel').addEventListener('change', (e) => selectLayout(e.target.value));
$('#lyScale').addEventListener('input', (e) => {
  $('#lyScaleVal').textContent = `${e.target.value}%`;
  if (lyKey) setLayout(lyKey, { scale: Number(e.target.value) / 100 });
});
['lyX', 'lyY'].forEach((id) => $(`#${id}`).addEventListener('change', () => {
  if (lyKey) setLayout(lyKey, { x: Number($('#lyX').value), y: Number($('#lyY').value) });
}));
$('#lyResetOne').addEventListener('click', async () => {
  if (!lyKey) return;
  await act('resetOverlay', 'layout', lyKey);
  if (lyKey === 'match') await act('resetOverlay', 'parts');
  toast('元の位置・大きさに戻しました');
});
$('#lyResetAll').addEventListener('click', async () => { await act('resetOverlay', 'layout'); await act('resetOverlay', 'parts'); toast('配置をすべて元に戻しました'); });
$('#styleReset').addEventListener('click', async () => { await act('resetOverlay', 'style'); toast('見た目を元に戻しました'); });

function buildTplGrid() {
  $('#tplGrid').innerHTML = Object.entries(TPL_LABELS).map(([k, label]) => `<label>${label}</label><input data-set="tpl.${k}">`).join('');
}

// ---------- 操作 ----------
const after = {
  result: (r) => {
    if (r.value && r.value.streakOut) toast(`${r.value.streakOut.name} さん ${r.value.streakOut.streak}連勝で交代！`);
    else if (r.value && r.value.switched && S.settings.games.order !== 'random' && !(S.data.roulette && Date.now() - S.data.roulette.id < 3000)) toast(`ゲームを「${r.value.switched}」に切り替えました`);
  },
  pickGame: (r) => { if (r.value) toast(`ゲームを「${r.value}」にしました`); },
  nextGame: (r) => { if (r.value) toast(`ゲームを「${r.value}」にしました`); },
  undo: (r) => { if (r.value === false) toast('取り消せる操作がありません'); else if (!r.error) toast('取り消しました'); },
  postAnnounce: (r) => { if (r.value && !r.value.ok) toast(r.value.message); else if (r.value) toast('告知を送信キューに入れました'); },
  copyCandidate: (r) => { if (r.value) toast('コピーしました。YouTube のチャットに貼り付けてください'); },
  exportCsv: (r) => { if (r.value) toast(`保存しました：${r.value}`); },
  ocInstall: (r) => { if (!r.error) toast('プラグインを入れました。わんコメの「プラグイン」画面でスイッチをオンにしてください'); },
  ytLogin: (r) => { if (!r.error) toast('ブラウザで Google にログインしてください'); },
  startNext: (r) => { if (r.value === false) toast('参加者が足りません'); },
};

document.addEventListener('click', async (e) => {
  const nav = e.target.closest('nav button[data-v]');
  if (nav) {
    $$('nav button[data-v]').forEach((x) => x.classList.toggle('active', x === nav));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'v-' + nav.dataset.v));
    if (nav.dataset.v === 'overlay') fitFrame();
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (btn && !btn.disabled) {
    const args = btn.dataset.args ? JSON.parse(btn.dataset.args) : [];
    const r = await act(btn.dataset.act, ...args);
    if (after[btn.dataset.act]) after[btn.dataset.act](r);
    return;
  }
  const choose = e.target.closest('[data-choose]');
  if (choose) {
    const key = choose.dataset.choose;
    const value = NUM_KEYS.has(key) ? Number(choose.dataset.value) : choose.dataset.value;
    await act('updateSettings', setPath(key, value));
    toast(`「${CHOICES[key].items[choose.dataset.value].name}」にしました（次の試合から）`);
    return;
  }
  const idCell = e.target.closest('td[data-edit]');
  if (idCell && !editingKey) startIdEdit(idCell);
});

function startIdEdit(td) {
  editingKey = td.dataset.edit;
  const input = document.createElement('input');
  input.value = P(editingKey).gameId || '';
  td.textContent = '';
  td.appendChild(input);
  input.focus();
  input.select();
  const finish = async (save) => {
    if (!editingKey) return;
    const key = editingKey;
    editingKey = null;
    if (save && input.value.trim() !== (P(key).gameId || '')) {
      const r = await act('setGameId', key, input.value);
      if (r.value) toast(CODE_MSG[r.value.code] || r.value.code);
    }
    render();
  };
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
  input.addEventListener('blur', () => finish(true));
}

$('#acceptSw').addEventListener('click', async () => {
  const on = !S.settings.accepting;
  await act('updateSettings', { accepting: on });
  toast(on ? '参加受付を開始しました' : '参加受付を締め切りました');
});
$$('[data-autopost]').forEach((cb) => cb.addEventListener('change', (e) => act('updateSettings', { autoPost: e.target.checked })));

$('#manualForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await act('addManual', $('#manualName').value, $('#manualId').value);
  if (r.value) {
    toast(CODE_MSG[r.value.code] || r.value.code);
    if (r.value.ok) { $('#manualName').value = ''; $('#manualId').value = ''; }
  }
});

$('#testForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#testName').value.trim() || 'テスト';
  const text = $('#testText').value.trim();
  if (!text) return;
  await act('testChat', name, text);
  $('#testText').value = '';
});

$('#endSet').addEventListener('click', async () => {
  const n = Number($('#endN').value);
  if (!(n >= 1)) return toast('1 以上の数を入れてください');
  const r = await act('setEndPlan', n);
  if (r.value) toast(`あと ${n} ${S.end ? S.end.unit : ''}で終了します。参加受付を締め切りました`);
});
$('#endClear').addEventListener('click', async () => {
  await act('clearEndPlan');
  toast('終了予告を取り消しました（参加受付は元の状態に戻しました）');
});

$('#targetInput').addEventListener('change', (e) => act('setTarget', e.target.value));
$('#targetInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

$('#soundTest').addEventListener('click', () => chime());

// 配信情報ダイアログ（mode: 'new' 新しい配信を始める / 'edit' 今の配信の情報を変更）
let sessMode = 'new';
function openSessionDialog(mode) {
  sessMode = mode;
  const d = S.data;
  const isNew = mode === 'new';
  $('#sessDlgTitle').textContent = isNew ? '新しい配信を始める' : '配信情報の変更';
  $('#sessOk').textContent = isNew ? 'はじめる' : '保存';
  $('#sgGame').value = d.game || '';
  $('#sgTitle').value = isNew ? '' : d.title || '';
  $('#sgHost').value = S.settings.hostName || '';
  $('#gameList').innerHTML = [...new Set([...(S.settings.recentGames || []), ...Object.values(S.coopPresets).map((v) => v.name)])]
    .map((g) => `<option value="${esc(g)}">`).join('');
  const players = Object.values(d.players).filter((p) => p.key !== 'host' && p.state !== 'removed').length;
  const unit = isCoop() ? 'プレイ' : '試合';
  $('#sessDlgNote').innerHTML = isNew
    ? (players || d.history.length
      ? `今の配信（参加者 ${players} 人・${d.history.length} ${unit}）は保存され、参加者・待機列・履歴が空になります。保存した記録は「対戦履歴 → 過去の配信データ」で見られます。<br>`
      : '')
      + '対戦形式・コマンド・オーバーレイなどの設定はそのまま引き継ぎます。'
    : '変更は今の配信にすぐ反映されます（参加者・履歴はそのまま）。';
  $('#sessDlg').showModal();
  $('#sgGame').focus();
}
['#newSessionHead', '#newSessionBtn', '#newSessionSet'].forEach((id) => $(id).addEventListener('click', () => openWizard('new')));
['#streamInfoBtn', '#editInfoBtn'].forEach((id) => $(id).addEventListener('click', () => openSessionDialog('edit')));
$('#sessCancel').addEventListener('click', () => $('#sessDlg').close());
$('#sessForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const info = { game: $('#sgGame').value, title: $('#sgTitle').value, hostName: $('#sgHost').value };
  const r = await act(sessMode === 'new' ? 'newSession' : 'setStreamInfo', info);
  if (r.error) return;
  $('#sessDlg').close();
  if (sessMode === 'new') {
    $('nav button[data-v="dash"]').click();
    toast('新しい配信を始めました');
  } else {
    toast('配信情報を保存しました');
  }
});
// ---------- 起動時のセットアップ ----------
const wz = { genre: 'versus', entry: 'open', hist: [] };
function wzShow(step, push = true) {
  const cur = $('#wiz .wstep:not([hidden])');
  if (push && cur && cur.dataset.step !== step) wz.hist.push(cur.dataset.step);
  $$('#wiz .wstep').forEach((el) => { el.hidden = el.dataset.step !== step; });
  const first = $(`#wiz .wstep[data-step="${step}"] input:not([type=checkbox])`);
  if (first && !first.value) first.focus();
}
function fillGameList() {
  $('#gameList').innerHTML = [...new Set([...(S.settings.games.list || []), ...(S.settings.recentGames || []), ...Object.values(S.coopPresets).map((v) => v.name)])]
    .map((g) => `<option value="${esc(g)}">`).join('');
}
// from: 'start'（起動時）| 'new'（「新しい配信を始める」ボタン：ジャンル選択から）
function openWizard(from = 'start') {
  const d = S.data;
  const players = Object.values(d.players).filter((p) => p.key !== 'host' && p.state !== 'removed').length;
  const fmt = isCoop() ? `協力プレイ（${labels().name}）` : d.entry === 'fixed' ? '対戦・指定したプレイヤー' : '対戦・途中参加型';
  $('#wzCurrent').textContent = `今の設定：${d.game ? `${d.game}・` : ''}${fmt}・参加者 ${players} 人・${d.history.length} ${isCoop() ? 'プレイ' : '試合'}`;
  fillGameList();
  const s = S.settings;
  $('#wzFGame').value = $('#wzOGame').value = d.game || '';
  $('#wzFirstTo').value = String(s.firstTo > 1 ? s.firstTo : 10);
  if (!$('#wzFirstTo').value) $('#wzFirstTo').value = '10';
  $('#wzOFirstTo').value = String(s.firstTo);
  if (!$('#wzOFirstTo').value) $('#wzOFirstTo').value = '1';
  $('#wzTeam').value = String(s.teamSize);
  $('#wzMode').value = s.mode;
  $('#wzOHost').value = $('#wzCHost').value = s.hostName;
  ['#wzFTitle', '#wzOTitle', '#wzCTitle'].forEach((id) => { $(id).value = ''; });
  if (d.entry === 'fixed' && d.current) { // 前回の 2 人を入れておく
    const [a, b] = d.current.teams;
    [[a[0], 'P1'], [b[0], 'P2']].forEach(([k, n]) => {
      $(`#wz${n}`).value = P(k).name; $(`#wz${n}id`).value = P(k).gameId || ''; $(`#wz${n}host`).checked = k === 'host';
    });
  }
  wz.hist = [];
  wzShow(from === 'new' ? 'genre' : 'start', false);
  if (!$('#wiz').open) $('#wiz').showModal();
}
$('#wiz').addEventListener('click', async (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.wz === 'continue') { $('#wiz').close(); toast('現在の設定のまま続けます'); }
  else if (t.dataset.wz === 'new') wzShow('genre');
  else if (t.dataset.genre) {
    wz.genre = t.dataset.genre;
    if (wz.genre === 'versus') wzShow('entry');
    else {
      const p = S.coopPresets[wz.genre];
      $('#wzCoopTitle').textContent = `協力プレイ（${p.name}）`;
      $('#wzCGame').value = S.data.game && S.settings.coop.preset === wz.genre ? S.data.game : p.name.split(' / ')[0];
      $('#wzParty').value = String(p.partySize);
      wzShow('coop');
    }
  } else if (t.dataset.entry) { wz.entry = t.dataset.entry; wzShow(wz.entry === 'fixed' ? 'fixed' : 'open'); }
  else if (t.hasAttribute('data-wzback')) wzShow(wz.hist.pop() || 'start', false);
  else if (t.dataset.layout === 'yes') {
    $('#wiz').close();
    $('nav button[data-v="overlay"]').click();
    toast('プレビューの枠をドラッグで移動、ホイールで拡大・縮小できます');
  } else if (t.dataset.layout === 'no') wzShow('later');
  else if (t.hasAttribute('data-wzclose')) { $('#wiz').close(); $('nav button[data-v="dash"]').click(); }
});
// 「自分（配信者）」は片方だけ。チェックしたら名前に配信者の名前を入れる
[['#wzP1host', '#wzP2host', '#wzP1'], ['#wzP2host', '#wzP1host', '#wzP2']].forEach(([me, other, name]) => $(me).addEventListener('change', () => {
  if ($(me).checked) { $(other).checked = false; if (!$(name).value) $(name).value = S.settings.hostName; }
}));
async function wzSubmit(cfg) {
  const r = await act('setupStream', cfg);
  if (r.error || !r.value || !r.value.ok) { if (r.value && r.value.error) toast(r.value.error); return; }
  const ft = cfg.firstTo > 1 ? `${cfg.firstTo}先` : '1本勝負';
  $('#wzDoneNote').textContent = cfg.entry === 'fixed'
    ? `${cfg.players.map((p) => p.name || S.settings.hostName).join(' vs ')}（${ft}）の対戦を組みました。`
    : cfg.genre === 'versus' ? `チャットの参加受付を始めました（${ft}）。` : 'チャットの参加受付を始めました。';
  wzShow('layout');
}
$('#wzFixed').addEventListener('submit', (e) => {
  e.preventDefault();
  const pl = (n) => ({ name: $(`#wz${n}`).value.trim(), id: $(`#wz${n}id`).value.trim(), host: $(`#wz${n}host`).checked });
  const players = [pl('P1'), pl('P2')];
  if (players.some((p) => !p.name && !p.host)) return toast('プレイヤーの名前を 2 人分入れてください');
  wzSubmit({ genre: 'versus', entry: 'fixed', players, game: $('#wzFGame').value, title: $('#wzFTitle').value, firstTo: Number($('#wzFirstTo').value) });
});
$('#wzOpen').addEventListener('submit', (e) => {
  e.preventDefault();
  wzSubmit({ genre: 'versus', entry: 'open', game: $('#wzOGame').value, title: $('#wzOTitle').value, hostName: $('#wzOHost').value,
    teamSize: Number($('#wzTeam').value), mode: $('#wzMode').value, firstTo: Number($('#wzOFirstTo').value) });
});
$('#wzCoop').addEventListener('submit', (e) => {
  e.preventDefault();
  wzSubmit({ genre: wz.genre, entry: 'open', game: $('#wzCGame').value, title: $('#wzCTitle').value, hostName: $('#wzCHost').value, partySize: Number($('#wzParty').value) });
});

// ゲーム候補ダイアログ
function openGameDialog() {
  const g = S.settings.games;
  $('#gdList').value = g.list.join('\n');
  $('#gdEvery').value = String(g.every);
  if ($('#gdEvery').value !== String(g.every)) {
    $('#gdEvery').insertAdjacentHTML('beforeend', `<option value="${g.every}">${g.every}試合（本）ごと</option>`);
    $('#gdEvery').value = String(g.every);
  }
  $('#gdOrder').value = g.order;
  $('#gdCount').value = g.count || 'game';
  $('#gameDlg').showModal();
  $('#gdList').focus();
}
['#gbEdit', '#editGamesBtn'].forEach((id) => $(id).addEventListener('click', openGameDialog));
$('#gameCancel').addEventListener('click', () => $('#gameDlg').close());
$('#gameForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const list = $('#gdList').value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const r = await act('updateSettings', { games: { list, every: Number($('#gdEvery').value), order: $('#gdOrder').value, count: $('#gdCount').value } });
  if (r.error) return;
  $('#gameDlg').close();
  toast(list.length ? `ゲームの候補を保存しました（${list.length} 件）` : 'ゲームの候補を空にしました');
});
$('#copyOv').addEventListener('click', async () => { await act('copy', $('#ovUrl').value); toast('コピーしました'); });

// 設定項目：変更したら即保存
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.set) {
    let v = el.value;
    if (el.type === 'checkbox') v = el.checked;
    else if (el.dataset.type === 'num') { v = Number(v); if (!Number.isFinite(v)) return; }
    else if (el.dataset.type === 'bool') v = v === 'true';
    else if (el.dataset.type === 'list') { v = v.split(/[,、]/).map((s) => s.trim()).filter(Boolean); if (!v.length) return render(); }
    await act('updateSettings', setPath(el.dataset.set, v));
    toast('保存しました');
  } else if (el.dataset.ov) {
    await act('updateSettings', { overlay: { [el.dataset.ov]: el.checked } });
  }
});

// YouTube
$('#ytSaveClient').addEventListener('click', async () => {
  const r = await act('ytSetClient', $('#ytClientId').value, $('#ytClientSecret').value);
  if (!r.error) { $('#ytClientSecret').value = ''; toast('保存しました'); }
});
$('#ytMinPoll').addEventListener('change', (e) => act('ytSetMinPoll', Number(e.target.value)));
function fillBroadcasts() {
  const sel = $('#ytBroadcasts');
  const label = { live: '配信中', testing: 'テスト中', ready: '準備完了', created: '予定', complete: '終了' };
  sel.innerHTML = broadcasts.length
    ? broadcasts.map((b, i) => `<option value="${i}">[${label[b.status] || b.status || '動画'}] ${esc(b.title)}</option>`).join('')
    : '<option value="">配信が見つかりませんでした</option>';
}
$('#ytFind').addEventListener('click', async () => {
  const r = await act('ytListBroadcasts');
  if (r.value) { broadcasts = r.value.filter((b) => b.liveChatId); fillBroadcasts(); toast(`${broadcasts.length} 件見つかりました`); }
});
$('#ytResolve').addEventListener('click', async () => {
  const r = await act('ytResolveVideo', $('#ytVideo').value);
  if (r.value) {
    broadcasts.unshift({ ...r.value, status: 'url' });
    fillBroadcasts();
    $('#ytBroadcasts').value = '0';
    toast('読み込みました。「チャットに接続」を押してください');
  }
});
$('#ytConnect').addEventListener('click', async () => {
  const b = broadcasts[Number($('#ytBroadcasts').value)];
  if (!b) return toast('先に配信を選んでください');
  const r = await act('ytConnect', { liveChatId: b.liveChatId, title: b.title });
  if (!r.error) toast('チャットに接続しています…');
});

// ドラッグで並べ替え
const ql = $('#queue');
ql.addEventListener('dragstart', (e) => {
  const li = e.target.closest('li[data-key]');
  if (!li) return;
  dragKey = li.dataset.key;
  li.classList.add('drag');
  e.dataTransfer.effectAllowed = 'move';
});
ql.addEventListener('dragover', (e) => {
  e.preventDefault();
  ql.querySelectorAll('li').forEach((l) => l.classList.remove('over'));
  const li = e.target.closest('li[data-key]');
  if (li) li.classList.add('over');
});
ql.addEventListener('dragend', () => { dragKey = null; render(); });
ql.addEventListener('drop', async (e) => {
  e.preventDefault();
  const li = e.target.closest('li[data-key]');
  const from = dragKey;
  dragKey = null;
  if (!li || !from || li.dataset.key === from) return render();
  const q = S.data.queue.filter((k) => k !== from);
  q.splice(q.indexOf(li.dataset.key), 0, from);
  await act('reorder', q);
});

// キーボード
document.addEventListener('keydown', async (e) => {
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (!$('#v-dash').classList.contains('active') || !S) return;
  if ((e.key === '1' || e.key === '2') && !e.repeat) {
    if (isCoop()) {
      if (S.data.party) await act('coopEnd', e.key === '1' ? 'clear' : 'wipe');
    } else if (S.data.current) {
      after.result(await act('result', Number(e.key)));
    }
  }
  if (e.key.toLowerCase() === 'z' && e.ctrlKey) after.undo(await act('undo'));
});

// オーバーレイのプレビューを枠に合わせて縮小
function fitFrame() {
  const wrap = $('.stagewrap');
  $('#ovFrame').style.transform = `scale(${wrap.clientWidth / 1920})`;
}
new ResizeObserver(fitFrame).observe($('.stagewrap'));

// ---------- 起動 ----------
buildTplGrid();
let wizardChecked = false;
function onFirstState() {
  if (wizardChecked) return;
  wizardChecked = true;
  if (S.settings.startupWizard && !S.automated) openWizard('start');
}
window.api.onState((s) => { S = s; render(); onFirstState(); });
window.api.getState().then((s) => { S = s; render(); onFirstState(); });
