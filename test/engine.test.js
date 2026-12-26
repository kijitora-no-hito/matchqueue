'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Engine, HOST, fmtPts } = require('../src/main/engine');

function chat(e, id, text, extra = {}) {
  return e.handleChat({ channelId: id, name: extra.name || id, text, member: !!extra.member });
}
function joinAll(e, ids) { for (const x of ids) chat(e, x, `!参加 ${x}ID`); }
function names(e, keys) { return keys.map((k) => e.P(k).name); }
// 現在の対戦を ['a', 'b'] や ['a・b', 'c・d'] の形で返す
function cur(e) { const c = e.data.current; return c ? c.teams.map((t) => e.teamName(t)) : null; }
function queue(e) { return names(e, e.data.queue); }
function collectPosts(e) { const posts = []; e.on('post', (p) => posts.push(p)); return posts; }

// ---------- 参加受付 ----------
test('ID なしの !参加 は拒否され、書き方が返信される', () => {
  const e = new Engine();
  const posts = collectPosts(e);
  chat(e, 'a', '!参加');
  assert.equal(e.data.queue.length, 0);
  assert.match(posts[0].text, /ゲーム内ID/);
});

test('全角の！や全角スペースでも参加できる', () => {
  const e = new Engine();
  chat(e, 'a', '！参加　AAA');
  assert.equal(e.P('yt:a').gameId, 'AAA');
});

test('重複 ID は拒否、!ID で変更できる', () => {
  const e = new Engine();
  chat(e, 'a', '!参加 SAME');
  chat(e, 'b', '!参加 same');
  assert.equal(e.P('yt:b'), undefined);
  chat(e, 'a', '!ID NEW');
  assert.equal(e.P('yt:a').gameId, 'NEW');
});

test('再参加は登録済み ID を使える', () => {
  const e = new Engine();
  chat(e, 'a', '!参加 A1');
  chat(e, 'a', '!辞退');
  assert.equal(e.data.queue.length, 0);
  chat(e, 'a', '!参加');
  assert.deepEqual(e.data.queue, ['yt:a']);
});

test('メンバー優先: メンバーは非メンバーより前に入る', () => {
  const e = new Engine({ settings: { memberPriority: true } });
  joinAll(e, ['a', 'b', 'c', 'd']);
  chat(e, 'm', '!参加 mID', { member: true });
  assert.equal(queue(e)[0], 'm');
});

test('受付締切中は参加できない（手動追加は可）', () => {
  const e = new Engine({ settings: { accepting: false } });
  chat(e, 'a', '!参加 aID');
  assert.equal(e.data.queue.length, 0);
  const r = e.addManual('手動さん', 'manualID');
  assert.equal(r.ok, true);
  assert.equal(e.settings.accepting, false);
});

test('コマンドでない発言は無視', () => {
  const e = new Engine();
  assert.equal(chat(e, 'a', '参加したい！'), null);
  assert.equal(chat(e, 'a', '!参加者多いね'), null);
});

// ---------- 1対1 ----------
test('2人揃うと対戦が組まれ、告知が出る', () => {
  const e = new Engine();
  const posts = collectPosts(e);
  joinAll(e, ['a', 'b']);
  assert.deepEqual(cur(e), ['a', 'b']);
  assert.ok(posts.some((p) => p.kind === 'announce' && p.text.includes('a vs b')));
});

test('勝ち抜き: 勝者が残り、連勝上限で交代', () => {
  const e = new Engine({ settings: { maxStreak: 2 } });
  joinAll(e, ['a', 'b', 'c', 'd']);
  assert.deepEqual(cur(e), ['a', 'b']);
  e.result(1);
  assert.deepEqual(cur(e), ['a', 'c']);
  assert.deepEqual(queue(e), ['d', 'b']);
  const r = e.result(1); // a 2連勝 → 交代
  assert.equal(r.streakOut.name, 'a');
  assert.deepEqual(cur(e), ['d', 'b']);
  assert.deepEqual(queue(e), ['c', 'a']);
});

test('ローテーション: 2人とも最後尾へ', () => {
  const e = new Engine({ settings: { mode: 'rotation' } });
  joinAll(e, ['a', 'b', 'c', 'd']);
  e.result(2);
  assert.deepEqual(cur(e), ['c', 'd']);
  assert.deepEqual(queue(e), ['a', 'b']);
});

test('取り消しで直前の状態に戻る', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b', 'c']);
  e.result(2);
  assert.deepEqual(cur(e), ['b', 'c']);
  e.undo();
  assert.deepEqual(cur(e), ['a', 'b']);
  assert.equal(e.P('yt:b').w, 0);
  assert.equal(e.data.history.length, 0);
});

test('対戦中の辞退は試合後に抜ける', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b', 'c']);
  chat(e, 'b', '!辞退');
  e.result(1);
  assert.equal(e.P('yt:b').state, 'left');
  assert.ok(!e.data.queue.includes('yt:b'));
});

test('不在の人は保留になり次の人と交代', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b', 'c']);
  e.absent('yt:b');
  assert.deepEqual(cur(e), ['a', 'c']);
  assert.equal(e.P('yt:b').state, 'held');
  e.resume('yt:b');
  assert.deepEqual(queue(e), ['b']);
});

// ---------- 配信者の参加 ----------
test('毎試合出る + ローテーション = 配信者 vs 列の先頭（旧・配信者チャレンジ）', () => {
  const e = new Engine({ settings: { mode: 'rotation', hostPlay: 'always' } });
  chat(e, 'a', '!参加 aID');
  assert.deepEqual(cur(e), ['配信者', 'a']);
  chat(e, 'b', '!参加 bID');
  e.result(2); // 配信者が負けても出続ける
  assert.deepEqual(cur(e), ['配信者', 'b']);
  assert.ok(!e.data.queue.includes(HOST));
});

test('旧形式の mode:host は ローテーション + 毎試合出る に移行される', () => {
  const e = new Engine({ settings: { mode: 'host' } });
  assert.equal(e.settings.mode, 'rotation');
  assert.equal(e.settings.hostPlay, 'always');
});

test('列に並ぶ: 配信者も普通の参加者として列に入り、負けたら最後尾', () => {
  const e = new Engine();
  joinAll(e, ['a']);
  e.updateSettings({ hostPlay: 'queue' });
  assert.deepEqual(cur(e), ['a', '配信者']);
  chat(e, 'b', '!参加 bID');
  e.result(1); // 配信者の負け
  assert.deepEqual(cur(e), ['a', 'b']);
  assert.deepEqual(queue(e), ['配信者']);
  e.updateSettings({ hostPlay: 'off' });
  assert.deepEqual(queue(e), []);
});

test('ローテーション + 列に並ぶ: 配信者も含めて全員が均等に回る', () => {
  const e = new Engine({ settings: { mode: 'rotation', hostPlay: 'queue' } });
  joinAll(e, ['a', 'b', 'c']); // 配信者は設定時点では列が空なので、a の参加後に列へ
  assert.deepEqual(cur(e), ['配信者', 'a']);
  assert.deepEqual(queue(e), ['b', 'c']);
  e.result(1);
  assert.deepEqual(cur(e), ['b', 'c']);
  assert.deepEqual(queue(e), ['配信者', 'a']);
  e.result(2);
  assert.deepEqual(cur(e), ['配信者', 'a']); // 一巡して配信者の番が戻る
});

test('勝ち抜きの王者役: 配信者は先頭から入り、連勝上限なしで勝ち続けられる', () => {
  const e = new Engine({ settings: { maxStreak: 2 } });
  joinAll(e, ['a', 'b', 'c', 'd']); // a vs b が始まっている
  e.cancelMatch();
  e.updateSettings({ hostPlay: 'champion' });
  assert.deepEqual(cur(e), ['配信者', 'a']);
  e.result(1); e.result(1); e.result(1); // 3連勝しても交代しない
  assert.equal(e.data.current.teams[0][0], HOST);
  assert.equal(e.data.streak, 3);
  e.result(2); // 配信者の負け → 挑戦者が王者、配信者は最後尾
  assert.equal(queue(e).at(-1), '配信者');
  assert.equal(e.data.streak, 1);
});

// ---------- 2対2 ----------
test('2対2: 列の順に 1・2番 vs 3・4番 で組む', () => {
  const e = new Engine({ settings: { teamSize: 2 } });
  joinAll(e, ['a', 'b', 'c']);
  assert.equal(e.data.current, null);
  joinAll(e, ['d', 'e', 'f']);
  assert.deepEqual(cur(e), ['a・b', 'c・d']);
});

test('2対2 勝ち抜き: 勝利チームが残り、負けチームは最後尾', () => {
  const e = new Engine({ settings: { teamSize: 2, maxStreak: 2 } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e', 'f']);
  e.result(1);
  assert.deepEqual(cur(e), ['a・b', 'e・f']);
  assert.deepEqual(queue(e), ['c', 'd']);
  const r = e.result(1); // 2連勝で交代
  assert.equal(r.streakOut.name, 'a・b');
  assert.deepEqual(cur(e), ['c・d', 'e・f']);
  assert.deepEqual(queue(e), ['a', 'b']);
});

test('2対2 ローテーション: 4人とも最後尾', () => {
  const e = new Engine({ settings: { teamSize: 2, mode: 'rotation' } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  e.result(2);
  assert.deepEqual(cur(e), ['e・f', 'g・h']);
  assert.deepEqual(queue(e), ['a', 'b', 'c', 'd']);
});

test('2対2 + 毎試合出る: 配信者 + 先頭 vs 次の2人', () => {
  const e = new Engine({ settings: { teamSize: 2, mode: 'rotation', hostPlay: 'always' } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(cur(e), ['配信者・a', 'b・c']);
  e.result(1);
  assert.deepEqual(cur(e), ['配信者・d', 'e・f']);
});

test('2対2 勝ち抜き + 毎試合出る: 配信者チームが負けたら配信者は新しい相方と挑戦', () => {
  const e = new Engine({ settings: { teamSize: 2, hostPlay: 'always' } });
  joinAll(e, ['a', 'b', 'c', 'd']);
  assert.deepEqual(cur(e), ['配信者・a', 'b・c']);
  e.result(2);
  assert.deepEqual(cur(e), ['b・c', '配信者・d']);
  assert.deepEqual(queue(e), ['a']);
});

test('2対2 不在: 列の先頭の人がそのチームに入る', () => {
  const e = new Engine({ settings: { teamSize: 2 } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e']);
  e.absent('yt:c');
  assert.deepEqual(cur(e), ['a・b', 'e・d']);
});

test('人数が足りなくなったら残留チームは列の先頭で待つ（連勝は維持）', () => {
  const e = new Engine({ settings: { teamSize: 2, rejoin: false } });
  joinAll(e, ['a', 'b', 'c', 'd']);
  e.result(1);
  assert.equal(e.data.current, null);
  assert.deepEqual(queue(e), ['a', 'b']);
  joinAll(e, ['e', 'f']);
  assert.deepEqual(cur(e), ['a・b', 'e・f']);
  e.result(1);
  assert.equal(e.data.streak, 2);
});

test('1対1 → 2対2 へ切り替えると次の試合から4人で組まれる', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b', 'c', 'd']);
  e.updateSettings({ teamSize: 2 });
  e.result(1); // a が勝ち残り、a + 次の人 vs 残り2人
  assert.deepEqual(cur(e), ['a・c', 'd・b']);
});

// ---------- 協力プレイ ----------
function coop(extra = {}) { return new Engine({ settings: { format: 'coop', ...extra } }); }
const guests = (e) => names(e, e.data.party.guests);

test('協力: 参加者は配信者のパーティーに入る（3人PT = ゲスト2人）', () => {
  const e = coop();
  const posts = collectPosts(e);
  joinAll(e, ['a', 'b', 'c']);
  assert.deepEqual(guests(e), ['a', 'b']);
  assert.deepEqual(queue(e), ['c']);
  assert.ok(e.isPlaying(HOST));
  assert.ok(posts.some((p) => p.kind === 'announce' && p.text.includes('第1プレイ')));
});

test('協力: ボス撃破で全員交代、次のパーティーが組まれる', () => {
  const e = coop();
  joinAll(e, ['a', 'b', 'c', 'd']);
  e.setTarget('マルギット');
  e.coopEnd('clear');
  assert.deepEqual(guests(e), ['c', 'd']);
  assert.deepEqual(queue(e), ['a', 'b']);
  assert.equal(e.P('yt:a').clears, 1);
  assert.equal(e.P(HOST).clears, 1);
  assert.equal(e.data.history[0].target, 'マルギット');
  assert.equal(e.data.party.target, 'マルギット'); // ボス名は次のプレイに引き継ぐ
});

test('協力: 全滅（配信者死亡）でも全員交代', () => {
  const e = coop();
  joinAll(e, ['a', 'b', 'c']);
  e.coopEnd('wipe');
  assert.deepEqual(guests(e), ['c', 'a']);
  assert.equal(e.P('yt:a').wipes, 1);
});

test('協力: ゲストが死亡したらそのゲストだけ抜ける（既定は次のプレイまで枠を空ける）', () => {
  const e = coop();
  joinAll(e, ['a', 'b', 'c']);
  e.coopDeath('yt:a');
  assert.deepEqual(guests(e), ['b']);
  assert.deepEqual(queue(e), ['c', 'a']);
  assert.equal(e.P('yt:a').deaths, 1);
  e.coopEnd('clear');
  assert.equal(e.P('yt:a').clears || 0, 0); // 死亡した人はクリアに数えない
  assert.deepEqual(guests(e), ['c', 'a']);
  assert.deepEqual(e.data.history[0].deaths, ['a']);
});

test('協力: 死亡枠をすぐ補充する設定 / 手動で今すぐ補充', () => {
  const e = coop({ coop: { refill: 'immediate' } });
  joinAll(e, ['a', 'b', 'c']);
  e.coopDeath('yt:a');
  assert.deepEqual(guests(e), ['b', 'c']);

  const f = coop();
  joinAll(f, ['a', 'b', 'c']);
  f.coopDeath('yt:a');
  assert.deepEqual(guests(f), ['b']);
  f.coopRefill();
  assert.deepEqual(guests(f), ['b', 'c']);
});

test('協力: 1人あたりのプレイ数を2にすると2プレイ続けて参加', () => {
  const e = coop({ coop: { preset: 'edf', partySize: 4, stayPlays: 2 } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(e.settings.coop.partySize, 4);
  assert.deepEqual(guests(e), ['a', 'b', 'c']);
  e.coopEnd('clear');
  assert.deepEqual(guests(e), ['a', 'b', 'c']);
  e.coopEnd('clear');
  assert.deepEqual(guests(e), ['d', 'e', 'a']);
});

test('協力: ゲームを地球防衛軍にすると4人PTになる', () => {
  const e = coop();
  joinAll(e, ['a', 'b', 'c']);
  e.updateSettings({ coop: { preset: 'edf' } });
  assert.equal(e.settings.coop.partySize, 4);
  assert.deepEqual(guests(e), ['a', 'b', 'c']);
  e.updateSettings({ coop: { partySize: 2 } });
  assert.deepEqual(guests(e), ['a']);
  assert.deepEqual(queue(e), ['b', 'c']);
});

test('協力: 不在のゲストは保留、すぐ次の人が入る', () => {
  const e = coop();
  joinAll(e, ['a', 'b', 'c']);
  e.absent('yt:b');
  assert.deepEqual(guests(e), ['a', 'c']);
  assert.equal(e.P('yt:b').state, 'held');
});

test('協力: 取り消しでプレイ結果を戻せる', () => {
  const e = coop();
  joinAll(e, ['a', 'b', 'c']);
  e.coopEnd('clear');
  e.undo();
  assert.deepEqual(guests(e), ['a', 'b']);
  assert.equal(e.data.history.length, 0);
});

test('対戦 ⇔ 協力 の切り替えで参加者は列に戻る', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b', 'c']);
  e.updateSettings({ format: 'coop' });
  assert.equal(e.data.current, null);
  assert.deepEqual(guests(e), ['a', 'b']);
  e.updateSettings({ format: 'versus' });
  assert.equal(e.data.party, null);
  assert.deepEqual(cur(e), ['a', 'b']);
  assert.deepEqual(queue(e), ['c']);
});

// ---------- 配信終了予告 ----------
test('終了予告：あと2試合（進行中を含む）で、それ以降は組まれない', () => {
  const e = new Engine({ settings: { mode: 'rotation' } });
  const posts = collectPosts(e);
  joinAll(e, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(cur(e), ['a', 'b']); // 第1試合
  const info = e.setEndPlan(2);
  assert.equal(info.endAt, 2);
  assert.equal(info.remaining, 2);
  assert.equal(e.settings.accepting, false);
  assert.ok(posts.some((p) => p.kind === 'info' && p.text.includes('あと2試合')));
  e.result(1);
  assert.deepEqual(cur(e), ['c', 'd']); // 第2試合（最後）
  assert.equal(e.endInfo().last, true);
  const r = e.result(1);
  assert.equal(r.finished, true);
  assert.equal(e.data.current, null);
  assert.equal(e.endInfo().finished, true);
  assert.ok(posts.some((p) => p.kind === 'info' && p.text.includes('すべて終了')));
  e.startNext();
  assert.equal(e.data.current, null); // 予定を超えては組まない
});

test('終了予告中は !参加 を締め切り、取り消すと受付と試合が再開する', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b']);
  e.setEndPlan(1);
  chat(e, 'x', '!参加 xID');
  assert.ok(!e.data.queue.includes('yt:x'));
  e.result(1);
  assert.equal(e.data.current, null);
  e.clearEndPlan();
  assert.equal(e.settings.accepting, true);
  assert.deepEqual(cur(e), ['a', 'b']); // 勝者 a と列に戻った b で再開
});

test('終了予告の予定表：ローテーションは誰が出るか、回りきらない人も分かる', () => {
  const e = new Engine({ settings: { mode: 'rotation' } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  e.setEndPlan(3);
  const sc = e.schedule();
  assert.deepEqual(sc.rows.map((r) => `${r.no}:${r.a} vs ${r.b}`), ['1:a vs b', '2:c vs d', '3:e vs f']);
  assert.equal(sc.rows[0].now, true);
  assert.deepEqual(sc.leftover, ['g']);
});

test('終了予告の予定表：勝ち抜きは「第n試合の勝者」で表示', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b', 'c', 'd']);
  e.setEndPlan(3);
  const sc = e.schedule();
  assert.deepEqual(sc.rows.map((r) => `${r.a} vs ${r.b}`), ['a vs b', '第1試合の勝者 vs c', '第2試合の勝者 vs d']);
  assert.deepEqual(sc.leftover, []);
});

test('終了予告（協力）：あと2プレイで終わり、パーティーの予定が出る', () => {
  const e = new Engine({ settings: { format: 'coop', coop: { partySize: 3, stayPlays: 1 } } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e']);
  e.setEndPlan(2);
  const sc = e.schedule();
  assert.deepEqual(sc.rows.map((r) => r.members), ['a・b', 'c・d']);
  assert.deepEqual(sc.leftover, ['e']);
  e.coopEnd('clear');
  assert.deepEqual(guests(e), ['c', 'd']);
  const r = e.coopEnd('clear');
  assert.equal(r.finished, true);
  assert.equal(e.data.party, null);
  e.clearEndPlan();
  assert.ok(e.data.party); // 取り消せば次のパーティーが組まれる
});

test('新しい配信回を始めると終了予告は消え、受付も元に戻る', () => {
  const e = new Engine();
  joinAll(e, ['a', 'b']);
  e.setEndPlan(1);
  e.newSession();
  assert.equal(e.data.endAt, null);
  assert.equal(e.settings.accepting, true);
});

// ---------- 配信オーバーレイの配置・見た目 ----------
test('オーバーレイの配置は一部だけ変えられ、範囲外の値は丸められる', () => {
  const e = new Engine();
  e.updateSettings({ overlay: { layout: { match: { x: 500, y: 600 } } } });
  assert.deepEqual(e.settings.overlay.layout.match, { x: 500, y: 600, scale: 1 });
  e.updateSettings({ overlay: { layout: { match: { scale: 99 }, queue: { x: 99999, y: 'abc' } } } });
  assert.equal(e.settings.overlay.layout.match.scale, 3);
  assert.equal(e.settings.overlay.layout.queue.x, 2120);
  assert.equal(e.settings.overlay.layout.queue.y, 40); // 数値でなければ初期値
});

test('オーバーレイの見た目：不正な色やフォント名は受け付けない', () => {
  const e = new Engine();
  e.updateSettings({ overlay: { style: { accent: '#00ff00', p1: 'red', font: 'BIZ UDPGothic";}body{', panelAlpha: 5 } } });
  const st = e.settings.overlay.style;
  assert.equal(st.accent, '#00ff00');
  assert.equal(st.p1, '#3d8bff');
  assert.equal(st.font, 'BIZ UDPGothicbody');
  assert.equal(st.panelAlpha, 1);
});

test('オーバーレイの配置・見た目を元に戻す（要素ごと／全部）', () => {
  const e = new Engine();
  e.updateSettings({ overlay: { layout: { match: { x: 1, y: 2, scale: 2 }, join: { x: 300 } }, style: { accent: '#123456' } } });
  e.resetOverlay('layout', 'match');
  assert.deepEqual(e.settings.overlay.layout.match, { x: 960, y: 1030, scale: 1 });
  assert.equal(e.settings.overlay.layout.join.x, 300);
  e.resetOverlay('layout');
  assert.equal(e.settings.overlay.layout.join.x, 40);
  e.resetOverlay('style');
  assert.equal(e.settings.overlay.style.accent, '#f5b62a');
});

test('以前の設定（配置・見た目なし）を読み込んでも初期値が入る', () => {
  const e = new Engine({ settings: { overlay: { match: false } } });
  assert.equal(e.settings.overlay.match, false);
  assert.equal(e.settings.overlay.layout.queue.x, 1880);
  assert.equal(e.publicState().overlay.style.panelAlpha, 0.7);
});

test('CSV にヘッダと試合が出る', () => {
  const e = new Engine({ settings: { teamSize: 2 } });
  joinAll(e, ['a', 'b', 'c', 'd']);
  e.result(2);
  const csv = e.historyCsv();
  assert.match(csv, /チームA/);
  assert.match(csv, /"2対2"/);
  assert.match(csv, /"c・d"/);
});

// ---------- 3対3 以上・大人数 ----------
test('3対3・4対4: 列の順に人数分ずつチームを組む', () => {
  const e = new Engine({ settings: { teamSize: 3 } });
  joinAll(e, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(e.data.current, null);
  joinAll(e, ['f']);
  assert.deepEqual(cur(e), ['a・b・c', 'd・e・f']);
  const e4 = new Engine({ settings: { teamSize: 4, mode: 'rotation', hostPlay: 'always' } });
  joinAll(e4, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.deepEqual(cur(e4), ['配信者・a・b・c', 'd・e・f・g']);
});

test('12対12: 24人そろえば組め、勝ち抜きでは勝利チームが残る', () => {
  const e = new Engine({ settings: { teamSize: 12, maxQueue: 100 } });
  const ids = Array.from({ length: 36 }, (_, i) => `p${i}`);
  joinAll(e, ids.slice(0, 23));
  assert.equal(e.data.current, null);
  joinAll(e, ids.slice(23));
  assert.equal(e.data.current.teams[0].length, 12);
  assert.equal(e.data.current.teams[1].length, 12);
  const winners = e.data.current.teams[0].slice();
  e.result(1);
  assert.deepEqual(e.data.current.teams[0], winners);
  assert.equal(e.P(e.data.current.teams[1][0]).name, 'p24');
});

test('人数は決められた値だけ。大人数にすると最大待機人数も足りるように上がる', () => {
  const e = new Engine();
  e.updateSettings({ teamSize: 5 });
  assert.equal(e.settings.teamSize, 1);
  e.updateSettings({ teamSize: 10 });
  assert.equal(e.settings.teamSize, 10);
  assert.equal(e.settings.maxQueue, 30);
  e.updateSettings({ teamSize: 12 });
  assert.equal(e.settings.maxQueue, 36);
});

test('大人数の告知は 200 文字に収まるよう「ほかN人」に縮める', () => {
  const e = new Engine({ settings: { teamSize: 12, maxQueue: 100 } });
  const ids = Array.from({ length: 30 }, (_, i) => `とても長い名前のプレイヤー${i}`);
  joinAll(e, ids);
  const t = e.announceText();
  assert.ok(t.length <= 200, t);
  assert.match(t, /ほか\d+人/);
  const e2 = new Engine({ settings: { teamSize: 3 } });
  joinAll(e2, ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.match(e2.announceText(), /a・b・c vs d・e・f/);
});

// ---------- 配信情報 ----------
test('配信情報（ゲーム名・タイトル・配信者名）を変更できる', () => {
  const e = new Engine();
  e.setStreamInfo({ game: '  スプラトゥーン3 \n', title: '参加型 #1', hostName: 'ねこ' });
  assert.equal(e.data.game, 'スプラトゥーン3');
  assert.equal(e.data.title, '参加型 #1');
  assert.equal(e.settings.hostName, 'ねこ');
  assert.equal(e.P(HOST).name, 'ねこ');
  assert.deepEqual(e.settings.recentGames, ['スプラトゥーン3']);
  e.setStreamInfo({ hostName: '   ' });
  assert.equal(e.settings.hostName, '配信者'); // 空なら既定の名前
  e.updateSettings({ tpl: { next: '{game} 第{no}試合 {p1} vs {p2}' } });
  joinAll(e, ['a', 'b']);
  assert.equal(e.announceText(), 'スプラトゥーン3 第1試合 a vs b');
});

test('新しい配信：ゲーム名は引き継ぎ（指定すれば変更）、タイトルは空に、最近のゲームに記録', () => {
  const e = new Engine();
  e.setStreamInfo({ game: 'A', title: 'T' });
  joinAll(e, ['a', 'b']);
  e.newSession();
  assert.equal(e.data.game, 'A');
  assert.equal(e.data.title, '');
  assert.equal(e.data.queue.length, 0);
  e.newSession({ game: 'B', title: 'T2', hostName: 'ホスト' });
  assert.equal(e.data.game, 'B');
  assert.equal(e.data.title, 'T2');
  assert.equal(e.P(HOST).name, 'ホスト');
  assert.deepEqual(e.settings.recentGames, ['B', 'A']);
});

test('古い保存データ（ゲーム名なし）も読める', () => {
  const e1 = new Engine();
  const saved = JSON.parse(JSON.stringify(e1.toJSON()));
  delete saved.data.game; delete saved.data.title; delete saved.settings.recentGames;
  const e = new Engine(saved);
  assert.equal(e.data.game, '');
  assert.deepEqual(e.settings.recentGames, []);
});

// ---------- 先取制（10先など） ----------
test('10先: どちらかが 10 本取るまで同じ対戦が続き、取消で 1 本ずつ戻せる', () => {
  const e = new Engine({ settings: { firstTo: 10 } });
  const posts = collectPosts(e);
  joinAll(e, ['a', 'b', 'c']);
  for (let i = 0; i < 9; i++) e.result(1);
  for (let i = 0; i < 9; i++) e.result(2);
  assert.deepEqual(cur(e), ['a', 'b']);
  assert.deepEqual(e.score(), [9, 9]);
  assert.equal(e.data.history.length, 0);
  e.result(2);
  e.undo();
  assert.deepEqual(e.score(), [9, 9]);
  const r = e.result(1);
  assert.deepEqual(r.score, [10, 9]);
  const h = e.data.history[0];
  assert.equal(h.firstTo, 10);
  assert.deepEqual(h.score, [10, 9]);
  assert.equal(h.games.length, 19);
  assert.equal(e.P('yt:a').w, 1); // 勝敗は対戦（10先）単位で数える
  assert.deepEqual(cur(e), ['a', 'c']); // 勝ち抜き：勝者が残る
  assert.deepEqual(e.score(), [0, 0]);
  assert.ok(posts.some((p) => p.kind === 'info' && /a の勝ち！ a 10-9 b（10先）/.test(p.text)));
});

test('1本勝負（既定）は今までどおり 1 回で決まり、結果のお知らせは出さない', () => {
  const e = new Engine();
  const posts = collectPosts(e);
  joinAll(e, ['a', 'b', 'c']);
  e.result(1);
  assert.deepEqual(e.data.history[0].score, [1, 0]);
  assert.ok(!posts.some((p) => p.kind === 'info'));
});

test('先取数は 1〜30 に丸める', () => {
  const e = new Engine();
  e.updateSettings({ firstTo: 99 });
  assert.equal(e.settings.firstTo, 30);
  e.updateSettings({ firstTo: 'x' });
  assert.equal(e.settings.firstTo, 1);
});

// ---------- ゲームの候補・切り替え・ルーレット ----------
test('ゲーム候補：2試合ごとに順番で切り替え、お知らせを出す', () => {
  const e = new Engine();
  const posts = collectPosts(e);
  e.updateSettings({ games: { list: ['スマブラ', ' スト6 ', '', 'スマブラ', '鉄拳8'], every: 2, order: 'order' } });
  assert.deepEqual(e.settings.games.list, ['スマブラ', 'スト6', '鉄拳8']); // 空行・重複を除く
  e.pickGame('スマブラ');
  joinAll(e, ['a', 'b', 'c']);
  assert.equal(e.gameLeft(), 2);
  e.result(1);
  assert.equal(e.data.game, 'スマブラ');
  assert.equal(e.gameLeft(), 1);
  const r = e.result(1);
  assert.equal(r.switched, 'スト6');
  assert.equal(e.data.game, 'スト6');
  assert.equal(e.gameLeft(), 2);
  assert.ok(posts.some((p) => p.kind === 'info' && /スト6/.test(p.text)));
  assert.equal(e.data.history[0].game, 'スマブラ'); // 履歴にはその試合のゲーム
  e.undo(); // 取り消すとゲームも戻る
  assert.equal(e.data.game, 'スマブラ');
  e.nextGame(); e.nextGame(); e.nextGame();
  assert.equal(e.data.game, 'スマブラ'); // 最後の次は先頭
});

test('ルーレット：今のゲーム以外から選び、演出用の情報を残す', () => {
  const e = new Engine();
  const posts = collectPosts(e);
  e.updateSettings({ games: { list: ['A', 'B', 'C'], every: 1, order: 'random' } });
  e.pickGame('A');
  e.random = () => 0.99;
  assert.equal(e.spinGame(), 'C');
  assert.equal(e.data.roulette.pick, 'C');
  assert.deepEqual(e.data.roulette.list, ['A', 'B', 'C']);
  assert.ok(posts.some((p) => /ルーレット.*C/.test(p.text)));
  e.random = () => 0;
  joinAll(e, ['a', 'b']);
  const r = e.result(1); // 1試合ごとにルーレット
  assert.equal(r.switched, 'A');
  assert.equal(e.publicState().game, 'A');
});

test('先取制：1 本ごとに数えると 10先の途中でもゲームが替わる / 1 対戦ごとも選べる', () => {
  const e = new Engine();
  e.updateSettings({ firstTo: 10, mode: 'rotation', games: { list: ['OMG', 'オラタン', 'スト6'], every: 3, order: 'mixed' } });
  assert.equal(e.settings.games.count, 'game'); // 既定は 1 本ごと
  e.pickGame('OMG');
  joinAll(e, ['a', 'b']);
  e.result(1); e.result(2);
  assert.equal(e.data.game, 'OMG');
  const r = e.result(1);
  assert.ok(r.continued);
  assert.equal(r.switched, 'オラタン');
  assert.equal(e.data.current.games.length, 3); // 同じ 10先 のまま
  for (let i = 0; i < 3; i++) e.result(1);
  assert.equal(e.data.game, 'スト6');
  e.random = () => 0;
  for (let i = 0; i < 3; i++) e.result(2);
  assert.ok(e.data.roulette, '一巡したら 10先の途中でもルーレット');
  e.undo();
  assert.equal(e.data.game, 'スト6'); // 取り消すとゲームも戻る
  e.result(2);
  // 決着まで進めると、履歴に 1 本ずつのゲームが残る
  while (e.data.history.length === 0) e.result(1);
  assert.deepEqual(e.data.history[0].gameNames.slice(0, 4), ['OMG', 'OMG', 'OMG', 'オラタン']);

  const m = new Engine();
  m.updateSettings({ firstTo: 3, mode: 'rotation', games: { list: ['A', 'B'], every: 1, order: 'order', count: 'match' } });
  m.pickGame('A');
  joinAll(m, ['a', 'b']);
  m.result(1); m.result(1);
  assert.equal(m.data.game, 'A'); // 1 対戦ごとなので途中では替わらない
  m.result(1);
  assert.equal(m.data.game, 'B');
});

test('一巡は順番どおり、その後ルーレット（3試合ずつ）', () => {
  const e = new Engine();
  e.updateSettings({ games: { list: ['OMG', 'オラトリオタングラム', 'ストリートファイター6'], every: 3, order: 'mixed' } });
  assert.equal(e.settings.games.order, 'mixed');
  e.pickGame('OMG');
  joinAll(e, ['a', 'b']);
  e.updateSettings({ mode: 'rotation' });
  const seen = [];
  const play3 = () => { let r; for (let i = 0; i < 3; i++) { seen.push(e.data.game); r = e.result(1); } return r; };
  assert.equal(play3().switched, 'オラトリオタングラム');
  assert.equal(e.data.roulette, null); // 一巡目はルーレットなし
  assert.equal(play3().switched, 'ストリートファイター6');
  e.random = () => 0;
  play3();
  assert.ok(e.data.roulette, '一巡したらルーレット');
  assert.equal(e.data.game, 'OMG'); // 今のゲーム（スト6）以外から
  play3();
  assert.equal(e.data.roulette.pick, 'オラトリオタングラム'); // その後も 3 試合ごとにルーレット
  assert.deepEqual(seen.slice(0, 9), ['OMG', 'OMG', 'OMG', 'オラトリオタングラム', 'オラトリオタングラム', 'オラトリオタングラム', 'ストリートファイター6', 'ストリートファイター6', 'ストリートファイター6']);
});

test('ゲーム候補が 1 つ以下・手動の時は自動で替わらない', () => {
  const e = new Engine();
  e.updateSettings({ games: { list: ['A'], every: 1 } });
  joinAll(e, ['a', 'b']);
  e.pickGame('A');
  e.result(1);
  assert.equal(e.data.game, 'A');
  assert.equal(e.gameLeft(), null);
});

// ---------- 特別ルール ----------
test('特別ルール：OFF の時は発動しない', () => {
  const e = new Engine({ settings: { firstTo: 10 } });
  joinAll(e, ['a', 'b']);
  for (let i = 0; i < 9; i++) e.result(1);
  assert.ok(!e.data.current.bonus);
  assert.equal(e.setBonus(), false);
  assert.equal(e.bonusHint(), null);
});

test('特別ルール：点差の付いたマッチポイントで自動発動し、次の 1 本が 3000万点', () => {
  const e = new Engine({ settings: { firstTo: 10, bonus: { enabled: true } } });
  const posts = collectPosts(e);
  joinAll(e, ['a', 'b', 'c']);
  for (let i = 0; i < 3; i++) e.result(2);
  for (let i = 0; i < 8; i++) e.result(1);
  assert.ok(!e.data.current.bonus); // 8-3：まだマッチポイントではない
  e.result(1); // 9-3
  assert.equal(e.data.current.bonus, 30000000);
  assert.equal(e.publicState().bonusText, '特別ルール！次の試合を取った方に3000万ポイント！！');
  assert.ok(posts.some((p) => p.kind === 'info' && /特別ルール.*3000万ポイント/.test(p.text)));
  e.result(2); // 負けていた側が取って大逆転
  const h = e.data.history[0];
  assert.equal(h.winSide, 1);
  assert.deepEqual(h.score, [9, 30000003]);
  assert.equal(h.pts[12], 30000000);
  assert.equal(e.data.current.bonus, undefined); // 次の対戦はふつう
});

test('特別ルール：取りやめると同じ対戦では自動で出直さない。手動ボタンでは出せる', () => {
  const e = new Engine({ settings: { firstTo: 3, bonus: { enabled: true, gap: 2 } } });
  joinAll(e, ['a', 'b']);
  e.result(1); e.result(1); // 2-0
  assert.ok(e.data.current.bonus);
  e.clearBonus();
  assert.equal(e.data.current.bonus, null);
  assert.equal(e.bonusHint(), null);
  assert.equal(e.setBonus(), 30000000);
  e.updateSettings({ bonus: { enabled: false } }); // OFF にしたら仕込み中のものも消える
  assert.equal(e.data.current.bonus, null);
});

test('特別ルール：点差が足りなければ自動発動しない', () => {
  const e = new Engine({ settings: { firstTo: 3, bonus: { enabled: true, gap: 2 } } });
  joinAll(e, ['a', 'b']);
  e.result(1); e.result(2); e.result(1); // 2-1
  assert.ok(!e.data.current.bonus);
});

test('ポイントの表示は万単位', () => {
  assert.equal(fmtPts(9), '9');
  assert.equal(fmtPts(30000000), '3000万');
  assert.equal(fmtPts(30000003), '3000万3');
});

test('先取制で決着したら「勝者」テロップ用の情報を残す（1本勝負では出さない）', () => {
  const e = new Engine({ settings: { firstTo: 2 } });
  joinAll(e, ['a', 'b', 'c']);
  e.result(2);
  assert.equal(e.data.lastWin, null);
  e.result(2);
  const w = e.publicState().lastWin;
  assert.equal(w.name, 'b');
  assert.equal(w.side, 1);
  assert.deepEqual(w.score, ['0', '2']);
  assert.equal(w.firstTo, 2);
  const id = w.id;
  e.updateSettings({ firstTo: 1 });
  e.result(1);
  assert.equal(e.data.lastWin.id, id);
});

test('オーバーレイの部分ごとの大きさは 0.3〜3 倍に収め、元に戻せる', () => {
  const e = new Engine();
  e.updateSettings({ overlay: { parts: { round: 5, card: 'x', games: 0.5, evil: 2 } } });
  assert.deepEqual(e.settings.overlay.parts, { round: 3, card: 1, games: 0.5, bonus: 1 });
  e.resetOverlay('parts');
  assert.deepEqual(e.settings.overlay.parts, { round: 1, card: 1, games: 1, bonus: 1 });
});

// ---------- 起動時のセットアップ ----------
test('セットアップ：指定したプレイヤー 2 人で 10先。決着したら一旦終わり（自動で次を組まない）、チャット参加は受け付けない', () => {
  const e = new Engine();
  joinAll(e, ['x', 'y', 'z']); // 前の配信の参加者
  const r = e.setupStream({ genre: 'versus', entry: 'fixed', game: 'スト6', firstTo: 10, players: [{ name: 'きじとら', host: true }, { name: 'すみ', id: 'sumi' }] });
  assert.equal(r.ok, true);
  assert.equal(e.data.entry, 'fixed');
  assert.equal(e.data.game, 'スト6');
  assert.equal(e.settings.firstTo, 10);
  assert.equal(e.settings.accepting, false);
  assert.equal(e.settings.hostName, 'きじとら');
  assert.deepEqual(cur(e), ['きじとら', 'すみ']);
  assert.equal(e.data.current.teams[0][0], HOST);
  for (let i = 0; i < 10; i++) e.result(2);
  assert.equal(e.data.history[0].winSide, 1);
  assert.equal(e.data.current, null); // 決着したら一旦終わり
  assert.ok(e.data.lastWin && e.data.lastWin.name === 'すみ');
  assert.equal(e.startNext(), true); // もう一度やる時は手で組む → 同じ 2 人
  assert.deepEqual(cur(e), ['きじとら', 'すみ']);
  assert.equal(e.data.current.no, 2);
  chat(e, 'v', '!参加 VID');
  assert.ok(!e.data.queue.includes('yt:v') && !e.P('yt:v'));
});

test('セットアップ：指定したプレイヤーは ID なしでもよい。名前がなければエラー', () => {
  const e = new Engine();
  assert.equal(e.setupStream({ genre: 'versus', entry: 'fixed', players: [{ name: 'A' }, { name: '' }] }).ok, false);
  assert.equal(e.setupStream({ genre: 'versus', entry: 'fixed', players: [{ name: 'A', host: true }, { name: 'B', host: true }] }).ok, false);
  const r = e.setupStream({ genre: 'versus', entry: 'fixed', firstTo: 3, players: [{ name: 'A' }, { name: 'B' }] });
  assert.equal(r.ok, true);
  assert.deepEqual(cur(e), ['A', 'B']);
  assert.equal(e.settings.hostPlay, 'off');
});

test('セットアップ：途中参加型・協力プレイ', () => {
  const e = new Engine();
  e.setupStream({ genre: 'versus', entry: 'open', game: 'スマブラ', teamSize: 2, mode: 'winner', firstTo: 1, hostName: '配信者X' });
  assert.equal(e.settings.accepting, true);
  assert.equal(e.settings.teamSize, 2);
  assert.equal(e.data.entry, 'open');
  assert.equal(e.P(HOST).name, '配信者X');
  e.setupStream({ genre: 'edf', game: '地球防衛軍6', partySize: 4 });
  assert.equal(e.settings.format, 'coop');
  assert.equal(e.settings.coop.preset, 'edf');
  assert.equal(e.settings.coop.partySize, 4);
  assert.ok(e.data.party);
});

test('セットアップ：協力プレイの後でも第1試合から数え、途中の告知は出さず最後に 1 回だけ告知する', () => {
  const e = new Engine({ settings: { format: 'coop' } });
  const posts = collectPosts(e);
  e.setupStream({ genre: 'versus', entry: 'fixed', firstTo: 10, players: [{ name: 'A' }, { name: 'B' }] });
  assert.equal(e.data.current.no, 1);
  const ann = posts.filter((p) => p.kind === 'announce');
  assert.equal(ann.length, 1);
  assert.equal(ann[0].text, '【第1試合】A vs B 準備お願いします！');
});
