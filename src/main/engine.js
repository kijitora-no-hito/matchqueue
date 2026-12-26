'use strict';
// 対戦進行エンジン。Electron に依存しない純粋なロジック（test/engine.test.js でテスト）。
// 状態が変わると 'change'、YouTube へ投稿したい文面があると 'post' を emit する。
//
// 試合は2チーム制：current.teams = [[key...], [key...]]（1対1 なら各1人、2対2 なら各2人）
// 配信者（HOST）の参加方法は settings.hostPlay で切り替える。

const { EventEmitter } = require('node:events');

const HOST = 'host';

// 対戦の人数（1チームあたり）。10・12 はボーダーブレイクなど大人数のチーム戦向け
const TEAM_SIZES = [1, 2, 3, 4, 10, 12];
const ANNOUNCE_MAX = 200; // YouTube チャットの文字数上限（poster.js と同じ）

const MODES = {
  winner: '勝ち抜き',
  rotation: 'ローテーション',
};

const HOST_PLAY = {
  off: '参加しない',
  always: '毎試合出る',
  queue: '列に並ぶ',
  champion: '勝ち抜きの王者役',
};

// 協力プレイのゲーム別の言い回し・既定人数
const COOP_PRESETS = {
  souls: { name: 'エルデンリング / ダークソウル', clear: 'ボス撃破', wipe: '全滅（ホスト死亡）', death: '死亡', target: 'ボス', partySize: 3 },
  edf: { name: '地球防衛軍', clear: 'ミッションクリア', wipe: 'ミッション失敗', death: '死亡', target: 'ミッション', partySize: 4 },
};

const DEFAULT_SETTINGS = {
  format: 'versus', // versus: 対戦 | coop: 協力
  coop: {
    preset: 'souls',
    partySize: 3, // 配信者を含む人数
    stayPlays: 1, // ゲスト1人あたりの連続参加プレイ数（0 = 死亡するまで）
    refill: 'nextPlay', // ゲスト死亡で空いた枠: nextPlay 次のプレイから補充 | immediate すぐ補充
  },
  mode: 'winner',
  teamSize: 1,
  hostPlay: 'off',
  maxStreak: 3,
  firstTo: 1, // 先取数（1 = 1本勝負、10 = 10本先取の「10先」）
  // 先取制の特別ルール（盛り上げ用）：次の 1 本だけ points 点。enabled = false なら一切出さない
  // auto: マッチポイントで点差が gap 以上になったら自動で発動。text はオーバーレイ・画面に出す文字
  bonus: { enabled: false, auto: true, points: 30000000, gap: 2, text: '特別ルール！次の試合を取った方に{points}ポイント！！' },
  rejoin: true,
  accepting: true,
  autoPost: true,
  maxQueue: 30,
  memberPriority: false,
  hostName: '配信者',
  recentGames: [], // 最近の配信で使ったゲーム名（新しい配信の入力候補）
  startupWizard: true, // 起動時に「続ける／新たにセットアップ」の画面を出す
  // 使うゲームの候補と切り替え。every = 何試合（協力はプレイ）ごとに替えるか（0 = 手動）
  // order: 'order' 候補の順番どおり | 'random' ルーレット（今のゲーム以外からランダム）
  // count: 先取制の数え方。'game' = 1 本ごと（10先の途中でも替わる）/ 'match' = 1 対戦（10先 1 回）ごと
  games: { list: [], every: 0, order: 'order', count: 'game' },
  gameIdMaxLength: 32,
  gameIdPattern: '',
  commands: {
    join: ['!参加', '!join'],
    leave: ['!辞退', '!leave'],
    position: ['!順番', '!q'],
    changeId: ['!ID', '!id'],
  },
  post: {
    minIntervalSec: 10,
    replies: 'batch', // batch | each | none
  },
  overlay: {
    match: true, queue: true, join: true, maskId: false, notices: true,
    // 配置（1920×1080 上の基準点の座標と拡大率）。基準点は要素ごとに決まっている（overlay.html の ANCHORS）
    layout: {
      join: { x: 40, y: 40, scale: 1 },
      queue: { x: 1880, y: 40, scale: 1 },
      match: { x: 960, y: 1030, scale: 1 },
      notices: { x: 40, y: 150, scale: 1 },
    },
    // 「現在の対戦」の中の各部分の大きさ（倍率）。round = MATCH・先取の帯、card = 対戦カード、games = 結果の一覧、bonus = 特別ルールの文字
    parts: { round: 1, card: 1, games: 1, bonus: 1 },
    // 見た目。font が空なら標準フォント
    style: {
      font: '',
      accent: '#f5b62a',
      p1: '#3d8bff',
      p2: '#ff4d5e',
      text: '#ffffff',
      panel: '#000000',
      panelAlpha: 0.7,
    },
  },
  sound: { candidate: true, volume: 0.5 }, // チャット投稿候補が増えた時の通知音
  server: { port: 17800 },
  tpl: {
    next: '【第{no}試合】{p1} vs {p2} 準備お願いします！ 次は {next} さん',
    party: '【第{no}プレイ】{target}参加：{members} さん 準備お願いします！ 次は {next} さん',
    join: '@{name} さん受付しました（ID: {id} / 待機 {pos} 番目）',
    needId: '@{name} さん ゲーム内IDを付けて「{cmd} ID」と書き込んでください',
    already: '@{name} さんは参加済みです（{pos}）',
    closed: '@{name} さん 現在は受付を締め切っています',
    full: '@{name} さん 待機列が満員です。少し待ってからもう一度どうぞ',
    badId: '@{name} さん ゲーム内IDの形式が正しくありません',
    dupId: '@{name} さん そのIDは他の参加者が登録済みです',
    position: '@{name} さんは {pos} です',
    notJoined: '@{name} さんは未参加です。「{cmd} ID」で参加できます',
    leave: '@{name} さん 辞退を受け付けました',
    leaveAfter: '@{name} さん この試合の後に抜けます',
    idChanged: '@{name} さん IDを {id} に変更しました',
    endNotice: '【お知らせ】本日はあと{n}{unit}で終了します！ 最後は第{last}{unit}です。参加受付は締め切りました',
    endDone: '【お知らせ】本日の{unit}はすべて終了しました！ ご参加ありがとうございました',
    seriesEnd: '【第{no}試合 結果】{win} の勝ち！ {p1} {score} {p2}（{rule}）',
    gameSwitch: '【ゲーム変更】ここからは「{game}」です！',
    gameRoulette: '【ルーレット】次のゲームは「{game}」に決定！',
    bonus: '【特別ルール】次の試合を取った方に{points}ポイント！！ 現在 {p1} {score} {p2}',
  },
};

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function mergeDeep(base, patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (isObj(v) && isObj(base[k])) mergeDeep(base[k], v);
    else if (v !== undefined) base[k] = clone(v);
  }
  return base;
}

function fill(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
}

// 全角の「！」「　」を半角に揃える
function normalize(text) {
  return String(text || '').replace(/！/g, '!').replace(/　/g, ' ').trim();
}

function nowIso() { return new Date().toISOString(); }

// 配信情報の文字列を整える（改行・制御文字を除き、長さを制限）
function cleanText(v, max) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

// 30000000 → "3000万"、30000012 → "3000万12"
function fmtPts(n) {
  n = Math.round(Number(n) || 0);
  if (n < 10000) return String(n);
  const man = Math.floor(n / 10000), rest = n % 10000;
  return `${man}万${rest || ''}`;
}

function freshData(hostName, info = {}) {
  return {
    sessionId: new Date().toISOString().replace(/[-:]/g, '').slice(0, 15),
    startedAt: nowIso(),
    game: cleanText(info.game, 60), // この配信のゲーム名
    title: cleanText(info.title, 100), // 配信タイトル・メモ（任意）
    seq: 0,
    players: {
      [HOST]: { key: HOST, name: hostName, gameId: '', member: false, w: 0, l: 0, joinedAt: nowIso(), state: 'active', leaveAfter: false },
    },
    queue: [],
    current: null, // 対戦中の試合
    party: null, // 協力プレイ中のパーティー
    champ: null, // 連勝中チームの teamId
    streak: 0,
    matchNo: 0,
    history: [],
    endAt: null, // 配信終了予告：この番号の試合・プレイで終わり（null なら予告なし）
    endPrevAccepting: null, // 予告前の参加受付の状態（取り消した時に戻す）
    gameCount: 0, // 今のゲームで終えた試合・プレイ数（ゲーム候補の自動切り替え用）
    playedGames: [], // この配信で 1 試合以上やったゲーム（「一巡は順番、その後ルーレット」用）
    roulette: null, // 直近のルーレット { id, list, pick }（オーバーレイ・画面の演出用）
    entry: 'open', // 参加のしかた：open 途中参加型（チャットで受付） | fixed 指定したプレイヤー
    lastWin: null, // 先取制の直近の決着 { id, name, score, firstTo, bonus }（「勝者〇〇！！」テロップ用）
  };
}

// 旧形式（1対1 専用の p1/p2、mode:'host'）からの移行
function migrate(settings, data) {
  if (settings.mode === 'host') { settings.mode = 'rotation'; settings.hostPlay = 'always'; }
  const c = data.current;
  if (c && !c.teams) data.current = { teams: [[c.p1], [c.p2]], no: c.no, startedAt: c.startedAt };
  for (const h of data.history) {
    if (h.teams) continue;
    h.teams = [[h.p1], [h.p2]];
    h.names = [[h.p1Name], [h.p2Name]];
    h.ids = [[h.p1Id], [h.p2Id]];
    h.winSide = h.win === h.p1 ? 0 : 1;
    if (h.mode === 'host') h.mode = 'rotation';
  }
  if (data.party === undefined) data.party = null;
  if (data.current && !Array.isArray(data.current.games)) data.current.games = [];
  if (data.endAt === undefined) { data.endAt = null; data.endPrevAccepting = null; }
  if (data.game === undefined) { data.game = ''; data.title = ''; }
  if (!Array.isArray(settings.recentGames)) settings.recentGames = [];
  if (data.gameCount === undefined) { data.gameCount = 0; data.roulette = null; }
  if (!Array.isArray(data.playedGames)) data.playedGames = [];
  if (data.lastWin === undefined) data.lastWin = null;
  if (data.entry === undefined) data.entry = 'open';
}

class Engine extends EventEmitter {
  constructor(saved = {}) {
    super();
    this.settings = mergeDeep(clone(DEFAULT_SETTINGS), saved.settings);
    this.data = saved.data || freshData(this.settings.hostName);
    if (!this.data.players[HOST]) this.data.players[HOST] = freshData(this.settings.hostName).players[HOST];
    migrate(this.settings, this.data);
    this.undoStack = [];
    if (!saved.data) this._applyHostPlay(); // 初回起動時も「列に並ぶ」等の設定どおりに配信者を列へ
    if (this._isCoop() && !this.data.party) this._newParty();
  }

  // ---------- 参照 ----------
  P(k) { return this.data.players[k]; }
  teamId(team) { return team.slice().sort().join('+'); }
  teamName(team) { return team.map((k) => this.P(k).name).join('・'); }
  _isCoop() { return this.settings.format === 'coop'; }
  _hostPinned() { return this.settings.hostPlay === 'always'; }
  _hostQueued() { return !this._isCoop() && (this.settings.hostPlay === 'queue' || this.settings.hostPlay === 'champion'); }
  coopLabels() { return COOP_PRESETS[this.settings.coop.preset] || COOP_PRESETS.souls; }

  isPlaying(k) {
    const { current: c, party } = this.data;
    if (c && c.teams.some((t) => t.includes(k))) return true;
    return !!party && (k === HOST || party.guests.includes(k));
  }

  statusOf(k) {
    const p = this.P(k);
    if (this.isPlaying(k)) return 'playing';
    if (this.data.queue.includes(k)) return 'waiting';
    return p.state; // active(列外) | held | left | done | removed
  }

  positionText(k) {
    if (this.isPlaying(k)) return this.data.party ? 'パーティー参加中' : '対戦中';
    const i = this.data.queue.indexOf(k);
    return i >= 0 ? `待機 ${i + 1} 番目` : '待機列外';
  }

  // 次の試合を組むのに列から必要な人数
  slotsNeeded() { return this.settings.teamSize * 2 - (this._hostPinned() ? 1 : 0); }

  preview() {
    const d = this.data, s = this.settings, n = s.teamSize;
    if (this._isCoop()) {
      const g = s.coop.partySize - 1;
      const names = d.queue.map((k) => this.P(k).name);
      const grp = (arr) => (arr.length ? arr.join('・') : null);
      return {
        items: [
          { label: '次に入る人', text: grp(names.slice(0, g)) },
          { label: 'その次', text: grp(names.slice(g, 2 * g)) },
        ],
        note: null,
      };
    }
    if (!d.current) return null;
    const names = d.queue.map((k) => this.P(k).name);
    const grp = (arr) => (arr.length === n ? arr.join('・') : null);
    if (s.mode === 'winner') {
      const label = n === 1 ? '勝者' : '勝利チーム';
      const champTeam = d.champ && d.current.teams.find((t) => this.teamId(t) === d.champ);
      const exempt = s.hostPlay === 'champion' && champTeam && champTeam.includes(HOST);
      const note = champTeam && !exempt && d.streak + 1 >= s.maxStreak
        ? `${this.teamName(champTeam)} が勝つと${s.maxStreak}連勝で交代` : null;
      return {
        items: [
          { label: '次の対戦', a: label, b: grp(names.slice(0, n)) },
          { label: 'その次', a: label, b: grp(names.slice(n, 2 * n)) },
        ],
        note,
      };
    }
    // ローテーション：列の順に組んだ場合をシミュレーション
    let i = 0;
    const hostName = this.P(HOST).name;
    const next = () => {
      const a = this._hostPinned() ? [hostName] : [];
      while (a.length < n && i < names.length) a.push(names[i++]);
      const b = [];
      while (b.length < n && i < names.length) b.push(names[i++]);
      return a.length === n && b.length === n ? { a: a.join('・'), b: b.join('・') } : { a: null, b: null };
    };
    return { items: [{ label: '次の対戦', ...next() }, { label: 'その次', ...next() }], note: null };
  }

  announceText() {
    const party = this.data.party;
    if (party) {
      if (!party.guests.length) return '';
      return fill(this.settings.tpl.party, {
        no: party.no,
        target: party.target ? `${party.target} ／ ` : '',
        members: party.guests.map((k) => this.P(k).name).join('・'),
        next: this.data.queue[0] ? this.P(this.data.queue[0]).name : '（募集中）',
        game: this.data.game,
        host: this.settings.hostName,
      });
    }
    const c = this.data.current;
    if (!c) return '';
    const n = this.settings.teamSize;
    const q = this.data.queue.slice(0, n).map((k) => this.P(k).name);
    // 大人数で 200 文字に収まらない時は「先頭の数人 ほかN人」に縮める
    const short = (names, keep) => (names.length > keep ? `${names.slice(0, keep).join('・')} ほか${names.length - keep}人` : names.join('・'));
    let text = '';
    for (const keep of [Infinity, 4, 2, 1]) {
      // 指定した 2 人の対戦では「次は ○○ さん」は出さない
      const tpl = this.data.entry === 'fixed' ? this.settings.tpl.next.replace(/[\s　]*次は[\s　]*\{next\}[\s　]*さん/, '') : this.settings.tpl.next;
      text = fill(tpl, {
        no: c.no,
        p1: short(c.teams[0].map((k) => this.P(k).name), keep),
        p2: short(c.teams[1].map((k) => this.P(k).name), keep),
        next: q.length ? short(q, keep) : '（募集中）',
        rule: this.ruleName(),
        game: this.data.game,
        host: this.settings.hostName,
      });
      if (text.length <= ANNOUNCE_MAX) break;
    }
    return text;
  }

  // ---------- 内部 ----------
  _changed() { this.emit('change'); }

  _snapshot() {
    const d = this.data;
    this.undoStack.push(JSON.stringify({ players: d.players, queue: d.queue, current: d.current, party: d.party, champ: d.champ, streak: d.streak, matchNo: d.matchNo, history: d.history, game: d.game, gameCount: d.gameCount, playedGames: d.playedGames }));
    if (this.undoStack.length > 30) this.undoStack.shift();
  }

  _take() { return this.data.queue.shift(); }

  _fill(prefill) {
    const t = prefill.slice();
    while (t.length < this.settings.teamSize && this.data.queue.length) t.push(this._take());
    return t;
  }

  _enqueueNew(k) {
    const q = this.data.queue;
    if (this.settings.memberPriority && this.P(k).member) {
      let i = 0;
      while (i < q.length && this.P(q[i]).member) i++;
      q.splice(i, 0, k);
    } else q.push(k);
  }

  // 試合を終えたプレイヤーを列に戻す
  _requeue(k) {
    if (!k) return;
    if (k === HOST) {
      if (this._hostQueued() && !this.data.queue.includes(HOST)) this.data.queue.push(HOST);
      return;
    }
    const p = this.P(k);
    if (p.leaveAfter) { p.leaveAfter = false; p.state = 'left'; return; }
    if (p.state !== 'active') return;
    if (!this.settings.rejoin) { p.state = 'done'; return; }
    if (!this.data.queue.includes(k)) this.data.queue.push(k);
  }

  // 列の先頭に戻す（試合が組めなかった・取りやめた時）
  _returnFront(keys) {
    for (const k of keys) {
      const p = this.P(k);
      if (k !== HOST && p.leaveAfter) { p.leaveAfter = false; p.state = 'left'; }
    }
    const back = keys.filter((k) => (k === HOST ? this._hostQueued() : this.P(k).state === 'active') && !this.data.queue.includes(k));
    this.data.queue.unshift(...back);
  }

  // 配信終了予告で、番号 no の試合・プレイが予定を超えるか
  _pastEnd(no) { return this.data.endAt != null && no > this.data.endAt; }

  // stay: 勝ち残るチーム（なければ空）。組めたら true
  _buildMatch(stay) {
    const s = this.settings, d = this.data, n = s.teamSize;
    if (this._pastEnd(d.matchNo + 1)) { // 終了予告の試合数に達したので、これ以上は組まない
      this._returnFront(stay);
      d.current = null;
      return false;
    }
    let teamA = stay.slice();
    if (teamA.length > n) { // 人数設定が減った場合は解散
      this._returnFront(teamA);
      teamA = [];
      d.champ = null; d.streak = 0;
    }
    const needHost = this._hostPinned() && !teamA.includes(HOST);
    const fromQueue = (n - teamA.length) + n - (needHost ? 1 : 0);
    if (d.queue.length < fromQueue) {
      this._returnFront(teamA);
      d.current = null;
      return false;
    }
    let teamB;
    if (teamA.length === 0) {
      teamA = this._fill(needHost ? [HOST] : []);
      teamB = this._fill([]);
    } else {
      teamA = this._fill(teamA);
      teamB = this._fill(needHost ? [HOST] : []);
    }
    d.matchNo++;
    d.current = { teams: [teamA, teamB], no: d.matchNo, startedAt: nowIso(), games: [] }; // games: 先取制の各試合の勝者（0 = 左, 1 = 右）
    if (s.autoPost) this.emit('post', { kind: 'announce', text: this.announceText() });
    return true;
  }

  _tryStart() {
    if (this._isCoop()) { this._ensureParty(); this._fillParty(); return; }
    if (this.data.current) return;
    this._buildMatch([]);
  }

  // ---------- 協力プレイ（内部） ----------
  _newParty(guests = [], stays = {}, target = '') {
    const d = this.data;
    d.matchNo++;
    d.party = { no: d.matchNo, guests, stays, dead: [], reserved: 0, target, startedAt: nowIso() };
  }

  _ensureParty() {
    if (!this.data.party && !this._pastEnd(this.data.matchNo + 1)) this._newParty();
  }

  // 空き枠を列から補充する。reserved（死亡で空いた、次のプレイまで空けておく枠）は除く
  _fillParty({ announce = true } = {}) {
    const d = this.data, party = d.party;
    if (!party) return [];
    const added = [];
    while (party.guests.length + party.reserved < this.settings.coop.partySize - 1 && d.queue.length) {
      const k = this._take();
      party.guests.push(k);
      party.stays[k] = 0;
      added.push(k);
    }
    if (added.length && announce && this.settings.autoPost) this.emit('post', { kind: 'announce', text: this.announceText() });
    return added;
  }

  // パーティーを解散して全員を列の先頭へ（形式の切り替え時）
  _dissolveParty() {
    const party = this.data.party;
    if (!party) return;
    this.data.party = null;
    this._returnFront(party.guests);
  }

  // hostPlay の変更を列に反映
  _applyHostPlay() {
    const d = this.data;
    const q = d.queue.filter((k) => k !== HOST);
    if (this._isCoop()) { d.queue = q; return; } // 協力プレイでは配信者は常にパーティーにいる
    if (this._hostQueued() && !this.isPlaying(HOST)) {
      if (this.settings.hostPlay === 'champion') q.unshift(HOST);
      else q.push(HOST);
    }
    d.queue = q;
  }

  _validateId(k, id) {
    const s = this.settings;
    if (!id || id.length > s.gameIdMaxLength) return 'badId';
    if (s.gameIdPattern) {
      try { if (!new RegExp(s.gameIdPattern).test(id)) return 'badId'; } catch { /* 不正な正規表現は無視 */ }
    }
    const lower = id.toLowerCase();
    const dup = Object.values(this.data.players).some((p) => p.key !== k && p.state !== 'removed' && (p.gameId || '').toLowerCase() === lower);
    return dup ? 'dupId' : null;
  }

  // ---------- 参加者操作（戻り値 {ok, code, vars}） ----------
  join({ key, channelId = '', name, member = false }, rawId) {
    const s = this.settings, d = this.data;
    const cmd = s.commands.join[0];
    let p = this.P(key);
    if (!s.accepting) return { ok: false, code: 'closed', vars: {} };
    if (p && (d.queue.includes(key) || this.isPlaying(key))) return { ok: false, code: 'already', vars: { pos: this.positionText(key) } };
    const gameId = normalize(rawId) || (p && p.gameId) || '';
    if (!gameId) return { ok: false, code: 'needId', vars: { cmd } };
    const err = this._validateId(key, gameId);
    if (err) return { ok: false, code: err, vars: { id: gameId } };
    if (d.queue.length >= s.maxQueue) return { ok: false, code: 'full', vars: {} };
    if (!p) {
      p = d.players[key] = { key, channelId, name, gameId, member, w: 0, l: 0, joinedAt: nowIso(), state: 'active', leaveAfter: false };
    } else {
      Object.assign(p, { name, gameId, member: member || p.member, state: 'active', leaveAfter: false });
    }
    this._enqueueNew(key);
    const pos = d.queue.indexOf(key) + 1;
    this._tryStart();
    this._changed();
    return { ok: true, code: 'join', vars: { id: gameId, pos } };
  }

  addManual(name, gameId) {
    name = normalize(name);
    if (!name) return { ok: false, code: 'noName', vars: {} };
    const existing = Object.values(this.data.players).find((p) => p.key.startsWith('manual:') && p.name === name);
    const key = existing ? existing.key : `manual:${++this.data.seq}`;
    const wasAccepting = this.settings.accepting;
    this.settings.accepting = true; // 手動追加は受付締切中でも可
    try { return this.join({ key, name }, gameId); } finally { this.settings.accepting = wasAccepting; }
  }

  leave(k) {
    const p = this.P(k);
    if (!p || k === HOST) return { ok: false, code: 'notJoined', vars: { cmd: this.settings.commands.join[0] } };
    if (this.isPlaying(k)) { p.leaveAfter = true; this._changed(); return { ok: true, code: 'leaveAfter', vars: {} }; }
    this.data.queue = this.data.queue.filter((x) => x !== k);
    p.state = 'left';
    this._changed();
    return { ok: true, code: 'leave', vars: {} };
  }

  changeId(k, rawId) {
    const p = this.P(k);
    if (!p || k === HOST) return { ok: false, code: 'notJoined', vars: { cmd: this.settings.commands.join[0] } };
    const id = normalize(rawId);
    const err = this._validateId(k, id);
    if (err) return { ok: false, code: err, vars: { id } };
    p.gameId = id;
    this._changed();
    return { ok: true, code: 'idChanged', vars: { id } };
  }

  position(k) {
    if (!this.P(k) || k === HOST) return { ok: false, code: 'notJoined', vars: { cmd: this.settings.commands.join[0] } };
    return { ok: true, code: 'position', vars: { pos: this.positionText(k) } };
  }

  // ---------- チャット ----------
  parseCommand(text) {
    const t = normalize(text);
    const lower = t.toLowerCase();
    for (const [type, aliases] of Object.entries(this.settings.commands)) {
      for (const a of aliases) {
        const al = normalize(a).toLowerCase();
        if (!al) continue;
        if (lower.startsWith(al) && (lower.length === al.length || lower[al.length] === ' ')) {
          return { type, arg: t.slice(al.length).trim() };
        }
      }
    }
    return null;
  }

  // msg: { channelId, name, text, member, key? }（key 省略時は YouTube のチャンネル ID から作る）
  handleChat(msg) {
    const cmd = this.parseCommand(msg.text);
    if (!cmd) return null;
    const key = msg.key || `yt:${msg.channelId}`;
    let r;
    switch (cmd.type) {
      case 'join': r = this.join({ key, channelId: msg.channelId, name: msg.name, member: !!msg.member }, cmd.arg); break;
      case 'leave': r = this.leave(key); break;
      case 'position': r = this.position(key); break;
      case 'changeId': r = this.changeId(key, cmd.arg); break;
      default: return null;
    }
    if (this.P(key) && msg.name) this.P(key).name = msg.name;
    this.emit('post', { kind: 'reply', text: fill(this.settings.tpl[r.code], { name: msg.name, ...r.vars }) });
    return cmd.type;
  }

  // ---------- 対戦進行 ----------
  // 先取制（10先など）の今のスコア [左, 右]
  // 特別ルールの 1 本は cur.pts[i] 点（ふつうは 1 点）
  score(cur = this.data.current) {
    const g = (cur && cur.games) || [];
    const pts = (cur && cur.pts) || [];
    const sc = [0, 0];
    g.forEach((x, i) => { sc[x] += pts[i] || 1; });
    return sc;
  }

  // 特別ルール「次の 1 本を取った方に N ポイント」を仕込む（先取制の対戦中のみ）
  setBonus() {
    const d = this.data, s = this.settings;
    if (!d.current || s.firstTo < 2 || !s.bonus.enabled) return false;
    this._snapshot();
    this._applyBonus();
    this._changed();
    return d.current.bonus;
  }

  bonusText() { return fill(this.settings.bonus.text, { points: fmtPts(this.settings.bonus.points) }); }

  _applyBonus() {
    const d = this.data, s = this.settings;
    const n = s.bonus.points;
    d.current.bonus = n;
    d.current.bonusUsed = true; // 1 回の対戦で 1 度だけ
    const sc = this.score();
    this.emit('post', { kind: 'info', text: fill(s.tpl.bonus, {
      points: fmtPts(n), p1: this.teamName(d.current.teams[0]), p2: this.teamName(d.current.teams[1]),
      score: `${sc[0]}-${sc[1]}`, no: d.current.no, game: d.game, host: s.hostName,
    }) });
  }

  clearBonus() {
    if (!this.data.current || !this.data.current.bonus) return false;
    this._snapshot();
    this.data.current.bonus = null;
    this._changed();
    return true;
  }

  // マッチポイントで点差が付いているか（特別ルールを勧める目安）
  bonusHint() {
    const c = this.data.current, s = this.settings;
    if (!c || s.firstTo < 2 || c.bonus || c.bonusUsed || !s.bonus.enabled) return null;
    const sc = this.score();
    const lead = sc[0] >= sc[1] ? 0 : 1;
    if (sc[lead] !== s.firstTo - 1 || sc[lead] - sc[1 - lead] < s.bonus.gap) return null;
    return { lead, gap: sc[lead] - sc[1 - lead] };
  }

  ruleName(n = this.settings.firstTo) { return n > 1 ? `${n}先` : '1本勝負'; }

  // side: 1 = 左チームの勝ち, 2 = 右チームの勝ち
  // 先取制では 1 本ごとに呼ぶ。どちらかが先取数に達したら対戦が終わり次の対戦を組む
  result(side) {
    const d = this.data, s = this.settings;
    if (!d.current || (side !== 1 && side !== 2)) return false;
    this._snapshot();
    const { teams, no, startedAt } = d.current;
    const idx = side - 1;
    const games = (d.current.games = d.current.games || []);
    const pts = (d.current.pts = d.current.pts || []);
    const gn = (d.current.gameNames = d.current.gameNames || []);
    gn[games.length] = d.game;
    games.push(idx);
    pts[games.length - 1] = d.current.bonus || 1;
    d.current.bonus = null;
    const sc = this.score();
    const firstTo = s.firstTo;
    const perGame = firstTo > 1 && s.games.count === 'game';
    if (sc[idx] < firstTo) { // まだ先取数に届いていない：対戦は続く
      // 特別ルール：点差の付いたマッチポイントで自動発動
      if (s.bonus.auto && this.bonusHint()) this._applyBonus();
      const switched = perGame ? this._countGame(true) : null; // 1 本ごとに数える時は 10先の途中でもゲームを替える
      this._changed();
      return { game: games.length, score: sc, continued: true, switched };
    }
    const win = teams[idx];
    const lose = teams[1 - idx];
    win.forEach((k) => this.P(k).w++);
    lose.forEach((k) => this.P(k).l++);
    d.history.unshift({
      no, mode: s.mode, startedAt, endedAt: nowIso(), method: 'manual',
      teams: clone(teams),
      names: teams.map((t) => t.map((k) => this.P(k).name)),
      ids: teams.map((t) => t.map((k) => this.P(k).gameId || '')),
      winSide: idx,
      firstTo, score: sc, games: games.slice(),
      pts: pts.some((p) => p > 1) ? pts.slice() : undefined,
      game: d.game,
      gameNames: new Set(gn).size > 1 ? gn.slice() : undefined, // 10先の途中でゲームが替わった時は 1 本ずつのゲーム
    });
    if (firstTo > 1) {
      d.lastWin = { id: Date.now(), no, name: this.teamName(win), side: idx, score: sc.map(fmtPts), firstTo, bonus: pts[games.length - 1] > 1 };
      this.emit('post', { kind: 'info', text: fill(s.tpl.seriesEnd, {
        no, win: this.teamName(win), p1: this.teamName(teams[0]), p2: this.teamName(teams[1]),
        score: `${fmtPts(sc[0])}-${fmtPts(sc[1])}`, rule: this.ruleName(firstTo), game: d.game, host: s.hostName,
      }) });
    }
    const wid = this.teamId(win);
    if (wid === d.champ) d.streak++;
    else { d.champ = wid; d.streak = 1; }

    let stay = [];
    let streakOut = null;
    d.current = null;
    if (s.mode === 'winner') {
      lose.forEach((k) => this._requeue(k));
      const exempt = s.hostPlay === 'champion' && win.includes(HOST);
      const capHit = !exempt && d.streak >= s.maxStreak;
      const leaving = win.some((k) => this.P(k).leaveAfter);
      if (capHit || leaving) {
        if (capHit) streakOut = { name: this.teamName(win), streak: d.streak };
        win.forEach((k) => this._requeue(k));
        d.champ = null; d.streak = 0;
      } else stay = win.slice();
    } else {
      teams.flat().forEach((k) => this._requeue(k));
      d.champ = null; d.streak = 0;
    }
    // 指定したプレイヤー（決まった 2 人）の先取制は、決着したら一旦終わり（次の対戦は「次の対戦を組む」で）
    const stop = d.entry === 'fixed' && firstTo > 1;
    const switched = this._countGame(false, stop);
    if (!stop) this._buildMatch(stay);
    const finished = !d.current && d.endAt != null && d.matchNo >= d.endAt;
    if (finished) this._emitEndDone();
    this._changed();
    return { streakOut, finished, score: sc, switched };
  }

  // ---------- 配信終了予告 ----------
  _unit() { return this._isCoop() ? 'プレイ' : '試合'; }

  _emitEndDone() {
    this.emit('post', { kind: 'info', text: fill(this.settings.tpl.endDone, { unit: this._unit(), game: this.data.game, host: this.settings.hostName }) });
  }

  // 今の試合・プレイの番号と、進行中かどうか
  _curNo() {
    const d = this.data;
    if (this._isCoop()) return { no: d.party ? d.party.no : d.matchNo, active: !!d.party };
    return { no: d.current ? d.current.no : d.matchNo, active: !!d.current };
  }

  // 「あと n 試合（プレイ）で終了」。進行中の試合・プレイも 1 つとして数える。以降の参加受付は締め切る
  setEndPlan(n) {
    const d = this.data, s = this.settings;
    n = Math.floor(Number(n));
    if (!(n >= 1 && n <= 99)) return false;
    const { no, active } = this._curNo();
    if (d.endAt == null) d.endPrevAccepting = s.accepting;
    d.endAt = (active ? no - 1 : d.matchNo) + n;
    s.accepting = false;
    this.emit('post', { kind: 'info', text: fill(s.tpl.endNotice, { n, last: d.endAt, unit: this._unit(), game: d.game, host: s.hostName }) });
    this._tryStart();
    this._changed();
    return this.endInfo();
  }

  clearEndPlan() {
    const d = this.data;
    if (d.endAt == null) return false;
    d.endAt = null;
    if (d.endPrevAccepting != null) this.settings.accepting = d.endPrevAccepting;
    d.endPrevAccepting = null;
    this._tryStart();
    this._changed();
    return true;
  }

  endInfo() {
    const d = this.data;
    if (d.endAt == null) return null;
    const { no, active } = this._curNo();
    const remaining = Math.max(0, d.endAt - no + (active ? 1 : 0));
    return { endAt: d.endAt, remaining, finished: remaining === 0, last: active && no === d.endAt, unit: this._unit() };
  }

  // 終了予告中の予定（結果は分からないので、勝ち抜きの勝者などは「第n試合の勝者」と表示する）
  // 戻り値 { rows: [{no, a, b} | {no, members, open}], leftover: [名前], note }
  schedule() {
    const d = this.data, s = this.settings;
    if (d.endAt == null) return null;
    const nm = (k) => this.P(k).name;
    const tok = (k) => ({ k, name: nm(k), size: 1 });
    const names = (toks) => toks.map((t) => t.name).join('・');
    const rows = [];
    const seen = new Set();
    const mark = (toks) => toks.forEach((t) => t.k && seen.add(t.k));
    const q = d.queue.map(tok);
    // 試合を終えた人を列に戻す（1回で終了の設定や、毎試合出る配信者は戻さない）
    const back = (toks) => {
      if (!s.rejoin) return;
      q.push(...toks.filter((t) => t.k !== HOST || this._hostQueued()));
    };
    const takeN = (n) => {
      const out = [];
      let c = 0;
      while (c < n && q.length) { const t = q.shift(); out.push(t); c += t.size; }
      return c >= n ? out : null;
    };
    let note = null;

    if (this._isCoop()) {
      const g = s.coop.partySize - 1;
      let no = d.party ? d.party.no : d.matchNo;
      let guests = d.party ? d.party.guests.map(tok) : [];
      const stays = d.party ? { ...d.party.stays } : {};
      if (d.party) { rows.push({ no, members: names(guests), open: g - guests.length, now: true }); mark(guests); }
      while (no < d.endAt && rows.length < 50) {
        no++;
        const staying = [];
        const leaving = [];
        for (const t of guests) {
          const c = (stays[t.k] || 0) + 1;
          if (s.coop.stayPlays > 0 && c >= s.coop.stayPlays) leaving.push(t);
          else { staying.push(t); stays[t.k] = c; }
        }
        back(leaving);
        guests = staying;
        while (guests.length < g && q.length) { const t = q.shift(); guests.push(t); stays[t.k] = 0; }
        rows.push({ no, members: names(guests), open: g - guests.length });
        mark(guests);
      }
      note = 'ゲストの死亡による交代は予定に含みません';
    } else {
      const n = s.teamSize;
      const hostTok = { k: HOST, name: nm(HOST), size: 1 };
      let no = d.current ? d.current.no : d.matchNo;
      let prev = d.current ? d.current.teams.map((t) => t.map(tok)) : null;
      if (prev) { rows.push({ no, a: names(prev[0]), b: names(prev[1]), now: true }); mark(prev.flat()); }
      while (no < d.endAt && rows.length < 50) {
        no++;
        let A;
        let B;
        if (s.mode === 'rotation' || !prev) {
          if (prev) back(prev.flat());
          A = this._hostPinned() ? [hostTok] : [];
          const restA = takeN(n - A.length);
          if (!restA) break;
          A = A.concat(restA);
          B = takeN(n);
        } else {
          // 勝ち抜き：前の試合の勝者が残り、敗者は列の最後尾へ（どちらが勝つかは分からない）
          const label = n === 1 ? '' : 'チーム';
          back([{ k: null, name: `第${no - 1}試合の敗者${label}`, size: n }]);
          A = [{ k: null, name: `第${no - 1}試合の勝者${label}`, size: n }];
          B = takeN(n);
          note = '勝ち抜きの連勝上限による交代は予定に含みません';
        }
        if (!B) break;
        rows.push({ no, a: names(A), b: names(B) });
        mark(A.concat(B));
        prev = [A, B];
      }
    }
    const lastRow = rows[rows.length - 1];
    const short = !lastRow || lastRow.no < d.endAt; // 人数が足りず予定を埋めきれない
    const leftover = d.queue.filter((k) => !seen.has(k)).map(nm);
    return { rows, leftover, note, short, unit: this._unit() };
  }

  undo() {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    Object.assign(this.data, JSON.parse(snap));
    this._changed();
    return true;
  }

  // ---------- 協力プレイ ----------
  // プレイ終了。result: 'clear'（ボス撃破・クリア）| 'wipe'（配信者死亡で全滅・失敗）
  coopEnd(result) {
    const d = this.data, s = this.settings, party = d.party;
    if (!party || (result !== 'clear' && result !== 'wipe')) return false;
    this._snapshot();
    const members = [HOST, ...party.guests];
    for (const k of members) {
      const p = this.P(k);
      if (result === 'clear') p.clears = (p.clears || 0) + 1;
      else p.wipes = (p.wipes || 0) + 1;
    }
    d.history.unshift({
      type: 'coop', no: party.no, mode: 'coop', preset: s.coop.preset, startedAt: party.startedAt, endedAt: nowIso(), method: 'manual',
      result, target: party.target,
      members,
      names: members.map((k) => this.P(k).name),
      ids: members.map((k) => this.P(k).gameId || ''),
      deaths: party.dead.map((k) => this.P(k).name),
      game: d.game,
    });
    // 規定プレイ数に達したゲスト・離脱予定のゲストは列の最後尾へ
    const staying = [];
    const stays = {};
    const leaving = [];
    for (const k of party.guests) {
      const n = (party.stays[k] || 0) + 1;
      if ((s.coop.stayPlays > 0 && n >= s.coop.stayPlays) || this.P(k).leaveAfter) leaving.push(k);
      else { staying.push(k); stays[k] = n; }
    }
    d.party = null;
    leaving.forEach((k) => this._requeue(k));
    const switched = this._countGame();
    if (this._pastEnd(d.matchNo + 1)) {
      // 終了予告のプレイ数に達した：残っていたゲストも列に戻して終わり
      staying.forEach((k) => this._requeue(k));
      this._emitEndDone();
      this._changed();
      return { result, left: leaving.length, finished: true };
    }
    this._newParty(staying, stays, party.target);
    const added = this._fillParty({ announce: false });
    if (s.autoPost && (added.length || staying.length)) this.emit('post', { kind: 'announce', text: this.announceText() });
    this._changed();
    return { result, left: leaving.length, switched };
  }

  // ゲストが死亡 → そのゲストはこのプレイから抜けて列の最後尾へ
  coopDeath(k) {
    const party = this.data.party;
    if (!party || !party.guests.includes(k)) return false;
    this._snapshot();
    const p = this.P(k);
    p.deaths = (p.deaths || 0) + 1;
    party.guests = party.guests.filter((x) => x !== k);
    delete party.stays[k];
    party.dead.push(k);
    if (this.settings.coop.refill === 'nextPlay') party.reserved++;
    this._requeue(k);
    this._fillParty();
    this._changed();
    return true;
  }

  // 空いている枠を今すぐ補充（次のプレイまで空けていた枠も含む）
  coopRefill() {
    const party = this.data.party;
    if (!party) return false;
    party.reserved = 0;
    const added = this._fillParty();
    this._changed();
    return added.length > 0;
  }

  setTarget(text) {
    const party = this.data.party;
    if (!party) return false;
    party.target = normalize(text).slice(0, 60);
    this._changed();
    return true;
  }

  // 対戦中・パーティー中のプレイヤーが不在 → 保留にして列の先頭の人と交代
  absent(k) {
    const d = this.data;
    if (d.party && d.party.guests.includes(k)) {
      this._snapshot();
      this.P(k).state = 'held';
      d.party.guests = d.party.guests.filter((x) => x !== k);
      delete d.party.stays[k];
      this._fillParty();
      this._changed();
      return true;
    }
    if (!d.current || !this.isPlaying(k) || k === HOST) return false;
    this._snapshot();
    this.P(k).state = 'held';
    const team = d.current.teams.find((t) => t.includes(k));
    if (d.champ === this.teamId(team)) { d.champ = null; d.streak = 0; }
    const rep = this._take();
    if (rep) {
      team[team.indexOf(k)] = rep;
      if (this.settings.autoPost) this.emit('post', { kind: 'announce', text: this.announceText() });
    } else {
      const others = d.current.teams.flat().filter((x) => x !== k);
      d.current = null;
      d.matchNo--;
      this._returnFront(others);
    }
    this._changed();
    return true;
  }

  // 現在の対戦を取りやめて全員を列の先頭に戻す
  cancelMatch() {
    const d = this.data;
    if (!d.current) return false;
    this._snapshot();
    const all = d.current.teams.flat();
    d.current = null;
    d.matchNo--;
    this._returnFront(all);
    this._changed();
    return true;
  }

  startNext() {
    this._tryStart();
    this._changed();
    return !!this.data.current;
  }

  // 配信者を列に入れる（hostPlay が queue / champion の時）
  hostJoin() {
    if (!this._hostQueued() || this.isPlaying(HOST) || this.data.queue.includes(HOST)) return false;
    if (this.settings.hostPlay === 'champion') this.data.queue.unshift(HOST);
    else this.data.queue.push(HOST);
    this._tryStart();
    this._changed();
    return true;
  }

  hold(k) {
    const p = this.P(k);
    if (!p || this.isPlaying(k)) return false;
    this.data.queue = this.data.queue.filter((x) => x !== k);
    if (k !== HOST) p.state = 'held';
    this._changed();
    return true;
  }

  resume(k) {
    const p = this.P(k);
    if (!p || k === HOST || this.isPlaying(k)) return false;
    p.state = 'active';
    p.leaveAfter = false;
    if (!this.data.queue.includes(k)) this.data.queue.push(k);
    this._tryStart();
    this._changed();
    return true;
  }

  remove(k) {
    const p = this.P(k);
    if (!p || k === HOST || this.isPlaying(k)) return false;
    this.data.queue = this.data.queue.filter((x) => x !== k);
    p.state = 'removed';
    this._changed();
    return true;
  }

  moveTop(k) {
    if (!this.data.queue.includes(k)) return false;
    this.data.queue = [k, ...this.data.queue.filter((x) => x !== k)];
    this._changed();
    return true;
  }

  reorder(keys) {
    const q = this.data.queue;
    if (!Array.isArray(keys) || keys.length !== q.length || !keys.every((k) => q.includes(k))) return false;
    this.data.queue = keys.slice();
    this._changed();
    return true;
  }

  setGameId(k, id) {
    return this.changeId(k, id);
  }

  updateSettings(patch) {
    const prevHostPlay = this.settings.hostPlay;
    const prevFormat = this.settings.format;
    const prevPreset = this.settings.coop.preset;
    const prevTeamSize = this.settings.teamSize;
    mergeDeep(this.settings, patch);
    const s = this.settings;
    const d = this.data;
    if (!MODES[s.mode]) s.mode = 'winner';
    if (!HOST_PLAY[s.hostPlay]) s.hostPlay = 'off';
    if (s.format !== 'coop') s.format = 'versus';
    if (!COOP_PRESETS[s.coop.preset]) s.coop.preset = 'souls';
    // ゲームを切り替えたら人数もそのゲームの既定値に（人数を同時に指定した場合を除く）
    if (prevPreset !== s.coop.preset && !(patch.coop && patch.coop.partySize)) s.coop.partySize = COOP_PRESETS[s.coop.preset].partySize;
    s.coop.partySize = Math.min(4, Math.max(2, Number(s.coop.partySize) || 3));
    s.firstTo = Math.min(30, Math.max(1, Math.round(Number(s.firstTo)) || 1));
    s.teamSize = TEAM_SIZES.includes(Number(s.teamSize)) ? Number(s.teamSize) : 1;
    // 大人数にしたら最大待機人数も足りるように（両チーム分＋次の 1 チーム分）
    if (prevTeamSize !== s.teamSize && s.maxQueue < s.teamSize * 3) s.maxQueue = s.teamSize * 3;
    if (s.maxStreak < 1) s.maxStreak = 1;
    this._sanitizeOverlay();
    s.hostName = cleanText(s.hostName, 30) || DEFAULT_SETTINGS.hostName;
    this.P(HOST).name = s.hostName;
    this._sanitizeGames();
    const b = s.bonus;
    b.enabled = !!b.enabled; b.auto = b.auto !== false;
    b.points = Math.min(9999999999, Math.max(2, Math.round(Number(b.points)) || DEFAULT_SETTINGS.bonus.points));
    b.gap = Math.min(30, Math.max(1, Math.round(Number(b.gap)) || 2));
    b.text = cleanText(b.text, 60) || DEFAULT_SETTINGS.bonus.text;
    if (!b.enabled && d.current && d.current.bonus) d.current.bonus = null;

    if (prevFormat !== s.format) {
      if (s.format === 'coop') {
        if (d.current) { const all = d.current.teams.flat(); d.current = null; d.matchNo--; this._returnFront(all); }
        d.champ = null; d.streak = 0;
      } else {
        this._dissolveParty();
      }
      this._applyHostPlay();
    } else if (prevHostPlay !== s.hostPlay) {
      this._applyHostPlay();
    }
    // 人数を減らした場合は溢れたゲストを列の先頭へ
    if (d.party) {
      const cap = s.coop.partySize - 1;
      if (d.party.guests.length > cap) this._returnFront(d.party.guests.splice(cap));
      d.party.reserved = Math.min(d.party.reserved, Math.max(0, cap - d.party.guests.length));
    }
    this._tryStart();
    this._changed();
    return s;
  }

  _sanitizeGames() {
    const g = (this.settings.games = Object.assign(clone(DEFAULT_SETTINGS.games), this.settings.games));
    const raw = Array.isArray(g.list) ? g.list : String(g.list || '').split(/\r?\n/);
    g.list = [...new Set(raw.map((x) => cleanText(x, 60)).filter(Boolean))].slice(0, 30);
    g.every = Math.min(99, Math.max(0, Math.round(Number(g.every)) || 0));
    if (!['random', 'mixed'].includes(g.order)) g.order = 'order';
    if (g.count !== 'match') g.count = 'game';
  }

  // オーバーレイの配置・見た目の値を安全な範囲に収める
  _sanitizeOverlay() {
    const o = this.settings.overlay;
    const clamp = (v, lo, hi, def) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : def);
    for (const [key, def] of Object.entries(DEFAULT_SETTINGS.overlay.layout)) {
      const l = (o.layout[key] = Object.assign({}, def, o.layout[key]));
      l.x = Math.round(clamp(l.x, -200, 2120, def.x));
      l.y = Math.round(clamp(l.y, -200, 1280, def.y));
      l.scale = Math.round(clamp(l.scale, 0.3, 3, 1) * 100) / 100;
    }
    const parts = Object.assign(clone(DEFAULT_SETTINGS.overlay.parts), o.parts);
    o.parts = {};
    for (const k of Object.keys(DEFAULT_SETTINGS.overlay.parts)) o.parts[k] = Math.round(clamp(parts[k], 0.3, 3, 1) * 100) / 100;
    const st = o.style;
    const hex = (v, def) => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : def);
    for (const k of ['accent', 'p1', 'p2', 'text', 'panel']) st[k] = hex(st[k], DEFAULT_SETTINGS.overlay.style[k]);
    st.panelAlpha = Math.round(clamp(st.panelAlpha, 0, 1, 0.7) * 100) / 100;
    st.font = String(st.font || '').replace(/[;{}<>"]/g, '').slice(0, 60);
  }

  // オーバーレイの配置（part: 'layout'）や見た目（part: 'style'）を初期値に戻す。key 指定でその要素だけ
  resetOverlay(part, key) {
    const def = DEFAULT_SETTINGS.overlay[part];
    if (!def) return false;
    if (key) {
      if (!def[key]) return false;
      this.settings.overlay[part][key] = clone(def[key]);
    } else {
      this.settings.overlay[part] = clone(def);
    }
    this._changed();
    return true;
  }

  // ---------- ゲーム候補の切り替え・ルーレット ----------
  // 対戦・プレイが 1 つ終わるごとに呼ぶ。規定数に達したら次のゲームへ。切り替えたらゲーム名を返す
  // mid = 先取制の途中 / noSwitch = 数えるだけで替えない（対戦を続けない時。次の 1 本で替わる）
  _countGame(mid = false, noSwitch = false) {
    const g = this.settings.games;
    const d = this.data;
    d.gameCount = (d.gameCount || 0) + 1;
    if (d.game && !d.playedGames.includes(d.game)) d.playedGames.push(d.game);
    if (noSwitch) return null;
    if (!(g.every > 0) || g.list.length < 2 || d.gameCount < g.every) return null;
    if (!mid && this._pastEnd(d.matchNo + 1)) return null; // 終了予告で次がないなら替えない
    if (g.order === 'mixed') {
      // 一巡は候補の順番どおり、全部やったらルーレット
      const i = g.list.indexOf(d.game);
      const rest = [...g.list.slice(i + 1), ...g.list.slice(0, Math.max(0, i))].filter((x) => !d.playedGames.includes(x));
      return rest.length ? this._switchGame(rest[0], 'next') : this.spinGame();
    }
    return g.order === 'random' ? this.spinGame() : this.nextGame();
  }

  // 次に替わるまでの残り数（自動切り替えしない時は null）
  gameLeft() {
    const g = this.settings.games;
    if (!(g.every > 0) || g.list.length < 2) return null;
    return Math.max(1, g.every - (this.data.gameCount || 0));
  }

  // 候補から 1 つ選んでゲームを替える（how: 'pick' 手動 | 'next' 順番 | 'roulette'）
  _switchGame(name, how = 'pick') {
    const d = this.data;
    const prev = d.game;
    this._applyStreamInfo(d, { game: name });
    d.gameCount = 0;
    if (how === 'roulette') {
      d.roulette = { id: Date.now(), list: this.settings.games.list.slice(), pick: d.game, prev };
    }
    if (how === 'roulette' || d.game !== prev) {
      const tpl = how === 'roulette' ? this.settings.tpl.gameRoulette : this.settings.tpl.gameSwitch;
      this.emit('post', { kind: 'info', text: fill(tpl, { game: d.game, prev, host: this.settings.hostName }) });
    }
    this._changed();
    return d.game;
  }

  pickGame(name) {
    const n = cleanText(name, 60);
    if (!n) return false;
    return this._switchGame(n, 'pick');
  }

  // 候補の順番で次のゲームへ（今のゲームが候補にない時は先頭）
  nextGame() {
    const list = this.settings.games.list;
    if (!list.length) return false;
    const i = list.indexOf(this.data.game);
    return this._switchGame(list[(i + 1) % list.length], 'next');
  }

  // ルーレット：候補からランダムに選ぶ（候補が 2 つ以上なら今のゲームは除く）
  spinGame() {
    const list = this.settings.games.list;
    if (!list.length) return false;
    const pool = list.length > 1 ? list.filter((g) => g !== this.data.game) : list;
    const pick = pool[Math.floor(this.random() * pool.length) % pool.length];
    return this._switchGame(pick, 'roulette');
  }

  random() { return Math.random(); }

  // 配信情報（ゲーム名・タイトル・配信者の名前）を変える。info の項目のうち指定したものだけ
  setStreamInfo(info = {}) {
    const prev = this.data.game;
    this._applyStreamInfo(this.data, info);
    if (this.data.game !== prev) this.data.gameCount = 0;
    this._changed();
    return { game: this.data.game, title: this.data.title, hostName: this.settings.hostName };
  }

  _applyStreamInfo(d, info) {
    if (info.game !== undefined) d.game = cleanText(info.game, 60);
    if (info.title !== undefined) d.title = cleanText(info.title, 100);
    if (info.hostName !== undefined) {
      this.settings.hostName = cleanText(info.hostName, 30) || DEFAULT_SETTINGS.hostName;
      if (d.players[HOST]) d.players[HOST].name = this.settings.hostName;
    }
    if (d.game) {
      const list = this.settings.recentGames.filter((g) => g !== d.game);
      this.settings.recentGames = [d.game, ...list].slice(0, 10);
    }
  }

  // 起動時のセットアップ画面から新しい配信を始める。古いデータを返す（アーカイブ用）
  // cfg: { genre: 'versus' | 'souls' | 'edf', entry: 'open' | 'fixed', game, title, hostName,
  //        players: [{ name, id, host }]（fixed の時。host = 配信者本人）, firstTo, teamSize, mode, partySize }
  setupStream(cfg = {}) {
    const genre = ['versus', 'souls', 'edf'].includes(cfg.genre) ? cfg.genre : 'versus';
    const coop = genre !== 'versus';
    const entry = !coop && cfg.entry === 'fixed' ? 'fixed' : 'open';
    let players = [];
    if (entry === 'fixed') {
      players = (cfg.players || []).slice(0, 2).map((p) => ({ name: cleanText(p.name, 30), id: cleanText(p.id, 32), host: !!p.host }));
      if (players.length !== 2 || players.some((p) => !p.host && !p.name)) return { ok: false, error: 'プレイヤーを 2 人入れてください' };
      if (players[0].host && players[1].host) return { ok: false, error: '配信者は 1 人だけ指定できます' };
    }
    const hostP = players.find((p) => p.host);
    const hostName = hostP && hostP.name ? hostP.name : cfg.hostName;
    // 途中の段階（前の形式のまま組まれる試合など）では告知を出さない。最後に 1 回だけ出す
    const autoPost = this.settings.autoPost;
    this.settings.autoPost = false;
    const old = this.newSession({ game: cfg.game, title: cfg.title, hostName });
    const patch = { format: coop ? 'coop' : 'versus' };
    if (coop) {
      patch.coop = { preset: genre };
      if (cfg.partySize) patch.coop.partySize = cfg.partySize;
      patch.accepting = true;
    } else if (entry === 'fixed') {
      // 2 人固定：1対1 のローテーション（対戦が終わるたび同じ 2 人で次の対戦）。チャットからの参加は受け付けない
      Object.assign(patch, { teamSize: 1, mode: 'rotation', hostPlay: hostP ? 'queue' : 'off', accepting: false });
    } else {
      if (cfg.teamSize) patch.teamSize = cfg.teamSize;
      if (cfg.mode) patch.mode = cfg.mode;
      patch.accepting = true;
    }
    if (!coop && cfg.firstTo) patch.firstTo = cfg.firstTo;
    this.updateSettings(patch);
    this.settings.autoPost = autoPost;
    // 新しい配信なので、形式を切り替える途中で組まれた試合・パーティーは捨てて 1 から数え直す
    const d = this.data;
    d.entry = entry;
    d.current = null; d.party = null; d.matchNo = 0; d.champ = null; d.streak = 0;
    d.queue = d.queue.filter((k) => k !== HOST);
    this._applyHostPlay();
    if (this._isCoop()) this._newParty();
    if (entry === 'fixed') {
      d.queue = [];
      for (const p of players) {
        if (p.host) { d.queue.push(HOST); continue; }
        const key = `manual:${++d.seq}`;
        d.players[key] = { key, channelId: '', name: p.name, gameId: p.id, member: false, w: 0, l: 0, joinedAt: nowIso(), state: 'active', leaveAfter: false };
        d.queue.push(key);
      }
    }
    this._tryStart();
    this.undoStack = [];
    this._changed();
    return { ok: true, old };
  }

  // 新しい配信回を始める。古いデータを返す（アーカイブ用）
  // info: { game, title, hostName }（省略した項目は前の配信から引き継ぐ。タイトルは引き継がない）
  newSession(info = {}) {
    const old = this.data;
    if (old.endPrevAccepting != null) this.settings.accepting = old.endPrevAccepting; // 終了予告で締め切っていた受付を戻す
    this.data = freshData(this.settings.hostName, { game: old.game });
    this._applyStreamInfo(this.data, info);
    this.undoStack = [];
    this._applyHostPlay();
    this._tryStart();
    this._changed();
    return old;
  }

  // ---------- 出力 ----------
  toJSON() { return { settings: this.settings, data: this.data }; }

  // OBS オーバーレイ用（チャンネル ID 等を含めない）
  publicState() {
    const d = this.data, s = this.settings;
    const mask = (id) => (!id ? '' : s.overlay.maskId ? id.slice(0, 3) + '***' : id);
    const pl = (k) => ({ name: this.P(k).name, gameId: k === HOST ? '' : mask(this.P(k).gameId) });
    const champTeam = d.current && d.champ && s.mode === 'winner' ? d.current.teams.find((t) => this.teamId(t) === d.champ) : null;
    const party = d.party;
    return {
      format: s.format,
      end: this.endInfo(),
      coop: party ? {
        no: party.no,
        target: party.target,
        labels: this.coopLabels(),
        members: [HOST, ...party.guests].map(pl),
        open: Math.max(0, s.coop.partySize - 1 - party.guests.length),
        dead: party.dead.map((k) => this.P(k).name),
      } : null,
      mode: s.mode,
      modeName: MODES[s.mode],
      teamSize: s.teamSize,
      firstTo: s.firstTo,
      bonusSample: s.bonus.enabled && s.firstTo > 1 ? fill(s.bonus.text, { points: fmtPts(s.bonus.points) }) : '',
      accepting: s.accepting,
      joinCmd: s.commands.join[0],
      overlay: s.overlay,
      game: d.game,
      gameList: s.games.list,
      gameLeft: this.gameLeft(),
      roulette: d.roulette,
      lastWin: d.lastWin,
      current: d.current ? { no: d.current.no, teams: d.current.teams.map((t) => t.map(pl)), firstTo: s.firstTo, score: this.score(), games: d.current.games || [], pts: d.current.pts || [], bonus: d.current.bonus || null } : null,
      bonusText: d.current && d.current.bonus ? fill(s.bonus.text, { points: fmtPts(d.current.bonus) }) : '',
      champ: champTeam ? { name: this.teamName(champTeam), streak: d.streak } : null,
      queue: d.queue.slice(0, 10).map((k) => ({ name: this.P(k).name })),
      queueCount: d.queue.length,
    };
  }

  historyCsv() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['番号', '形式', '人数', '開始', '終了', 'チームA / パーティー', 'ID', 'チームB', 'チームB ID', '結果', 'ボス・ミッション', '死亡', '判定', 'ゲーム']];
    for (const h of this.data.history.slice().reverse()) {
      const method = h.method === 'manual' ? '手動' : h.method;
      if (h.type === 'coop') {
        const lb = COOP_PRESETS[h.preset] || COOP_PRESETS.souls;
        rows.push([h.no, '協力', `${h.names.length}人`, h.startedAt, h.endedAt, h.names.join('・'), h.ids.join('・'), '', '',
          h.result === 'clear' ? lb.clear : lb.wipe, h.target, h.deaths.join('・'), method, h.game || '']);
        continue;
      }
      const n = h.names[0].length;
      rows.push([h.no, MODES[h.mode] || h.mode, `${n}対${n}`, h.startedAt, h.endedAt,
        h.names[0].join('・'), h.ids[0].join('・'), h.names[1].join('・'), h.ids[1].join('・'),
        `${h.names[h.winSide].join('・')} の勝ち${h.firstTo > 1 ? `（${h.firstTo}先 ${h.score[0]}-${h.score[1]}）` : ''}`, '', '', method, h.game || '']);
    }
    return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
  }
}

module.exports = { fmtPts, Engine, HOST, MODES, TEAM_SIZES, HOST_PLAY, COOP_PRESETS, DEFAULT_SETTINGS, fill, normalize };
