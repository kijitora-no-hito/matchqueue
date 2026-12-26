'use strict';
// 開発用の動作確認スクリプト。
//   $env:MATCHQUEUE_SMOKE = "出力フォルダ"; $env:MATCHQUEUE_USERDATA = "一時フォルダ"; npx electron .
// テスト用チャットで参加者を入れ、数試合進めて各画面のスクリーンショットを保存して終了する。

const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = async function smoke({ app, win, actions, engine }) {
  const out = process.env.MATCHQUEUE_SMOKE;
  fs.mkdirSync(out, { recursive: true });
  const errors = [];
  win.webContents.on('console-message', (e) => {
    const level = e.level ?? e.params?.level;
    if (level === 'error' || level === 3) errors.push(e.message ?? e.params?.message);
  });
  const shot = async (name) => {
    win.webContents.invalidate(); // 裏に隠れたウィンドウでも描き直させる（古い画像が撮れるのを防ぐ）
    await sleep(400);
    const img = await win.webContents.capturePage(undefined, { stayHidden: true });
    fs.writeFileSync(path.join(out, `${name}.png`), img.toPNG());
  };
  const view = (v) => win.webContents.executeJavaScript(`document.querySelector('nav button[data-v="${v}"]').click()`);

  try {
    await actions.updateSettings({ server: { port: 17899 } }); // 本番起動中のアプリとポートがぶつからないように
    await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
    await sleep(500);
    await shot('01-empty');
    // 新しい配信を始めるダイアログ（ヘッダーのボタン）
    await win.webContents.executeJavaScript(`document.getElementById('newSessionHead').click()`);
    await shot('01a-new-session');
    await win.webContents.executeJavaScript(`(() => {
      document.getElementById('sgGame').value = 'スプラトゥーン3';
      document.getElementById('sgTitle').value = '視聴者参加型ルームマッチ #12';
      document.getElementById('sgHost').value = 'きじとら';
      document.getElementById('sessOk').click();
    })()`);
    await sleep(300);
    if (engine.data.game !== 'スプラトゥーン3' || engine.P('host').name !== 'きじとら') errors.push('新しい配信のダイアログで配信情報が保存されていない');
    await shot('01b-after-new-session');

    const joins = [
      ['たけのこ隊長', '!参加 Takenoko#1234'], ['sora_gg', '！参加　SORA-77'], ['みけねこ', '!参加'],
      ['みけねこ', '!参加 mike_neko'], ['Kenji', '!join KNJ_99'], ['ぽんず', '!参加 SORA-77'],
      ['ぽんず', '!参加 ponzu'], ['ユウ', '!参加 yuu_0'], ['Kenji', '!順番'], ['通りすがり', 'こんばんは！'],
    ];
    for (const [n, t] of joins) actions.testChat(n, t);
    actions.result(1);
    actions.result(1);
    actions.testChat('sora_gg', '!ID SORA-88');
    await shot('02-dash');

    await view('players'); await shot('03-players');
    await view('format'); await shot('04-format');
    await view('history'); await shot('05-history');
    await view('overlay'); await sleep(1200); await shot('06-overlay');
    await view('settings'); await shot('07-settings');

    // 配信終了予告：予定表の表示と取り消し
    actions.setEndPlan(2);
    await view('dash'); await shot('07a-end-plan');
    const schedRows = await win.webContents.executeJavaScript(`document.querySelectorAll('#next .sched li').length`);
    if (schedRows !== 2) throw new Error(`終了までの予定が 2 件表示されていない: ${schedRows}`);
    actions.clearEndPlan();

    // 配信オーバーレイの編集：プレビュー内でドラッグ・ホイールして設定に反映されるか
    await view('overlay'); await sleep(1000);
    const frame = win.webContents.mainFrame.frames.find((f) => f.url.includes('/overlay'));
    if (!frame) throw new Error('オーバーレイのプレビューが見つからない');
    await frame.executeJavaScript(`(() => {
      const box = document.getElementById('b-queue');
      const r = box.getBoundingClientRect();
      const x = r.left + 50, y = r.top + 50;
      box.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, clientY: y, bubbles: true, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: x - 300, clientY: y + 200, bubbles: true, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent('pointerup', { clientX: x - 300, clientY: y + 200, bubbles: true, pointerId: 1 }));
      box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }));
    })()`);
    await sleep(800);
    const ql = engine.settings.overlay.layout.queue;
    if (ql.x !== 1580 || ql.y !== 240 || ql.scale !== 1.05) throw new Error(`ドラッグ・ホイールが反映されていない: ${JSON.stringify(ql)}`);
    await actions.updateSettings({ overlay: { style: { accent: '#4fc3ff', p1: '#2e7d32', p2: '#6a1b9a', panel: '#10233f', panelAlpha: 0.85, font: 'BIZ UDPMincho' } } });
    await sleep(800); await shot('07b-overlay-edit');
    await actions.resetOverlay('layout'); await actions.resetOverlay('style');

    // 2対2 + 配信者が毎試合出る
    await actions.updateSettings({ teamSize: 2, hostPlay: 'always' });
    for (const [n, t] of [['つばさ', '!参加 TSUBASA'], ['ハル', '!参加 haru_h'], ['かえで', '!参加 kaede']]) actions.testChat(n, t);
    actions.result(2);
    await view('dash'); await shot('08-dash-2v2');
    await view('overlay'); await sleep(800); await shot('09-overlay-2v2');
    await view('format'); await shot('10-format');
    await view('history'); await shot('11-history');

    // 3対3・12対12（ボーダーブレイクモード）
    await actions.updateSettings({ teamSize: 3, hostPlay: 'off', mode: 'rotation' });
    for (let i = 0; i < 6; i++) actions.testChat(`三人目${i}`, `!参加 TRIO-${i}`);
    actions.result(1);
    await view('dash'); await sleep(1200); await shot('11a-dash-3v3');
    await actions.updateSettings({ teamSize: 12 });
    for (let i = 0; i < 24; i++) actions.testChat(`ボダ${i}号機`, `!参加 BB-${1000 + i}`);
    actions.result(1);
    await view('dash'); await sleep(1200); await shot('11b-dash-12v12');
    await view('overlay'); await sleep(1500); await shot('11c-overlay-12v12');
    if (!engine.data.current || engine.data.current.teams[0].length !== 12) errors.push('12対12 の試合が組まれていない');
    // 10先（10本先取）：1 本ずつ結果を入れ、終わった対戦の結果が残るか
    await actions.updateSettings({ teamSize: 1, hostPlay: 'off', mode: 'winner', firstTo: 10 });
    actions.cancelMatch();
    actions.startNext();
    for (const w of [1, 2, 1, 1, 2, 2, 1, 1, 1, 2, 1, 1, 2, 1, 2, 1]) actions.result(w); // 左 10 - 右 6 で決着
    const h10 = engine.data.history[0];
    if (!h10 || h10.firstTo !== 10 || h10.score.join('-') !== '10-6') errors.push('10先の結果が履歴に入っていない');
    for (const w of [2, 1, 2]) actions.result(w); // 次の対戦の途中（1-2）
    await view('dash'); await sleep(1500); await shot('11d-dash-first-to-10');
    await view('overlay'); await sleep(2500);
    await win.webContents.executeJavaScript("(() => { const s = document.querySelector('#lySel'); s.value = 'match'; s.dispatchEvent(new Event('change')); })()");
    await sleep(800); await shot('11e-overlay-first-to-10');
    await view('history'); await sleep(1500); await shot('11f-history-first-to-10');
    const last = await win.webContents.executeJavaScript(`document.querySelectorAll('#match .lastres ol.games li').length`);
    if (last < 10) errors.push(`直前の結果のリストが表示されていない: ${last}`);

    // 特別ルール：点差の付いたマッチポイントで自動発動（ギラギラ表示）
    await actions.updateSettings({ bonus: { enabled: true } });
    actions.cancelMatch(); actions.startNext();
    // 配信画面（OBS と同じ、編集モードでない）を別ウィンドウで開いて特別ルール・勝者テロップを撮る
    const { BrowserWindow } = require('electron');
    const ov = new BrowserWindow({ width: 1920, height: 1080, show: false, useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false } });
    await ov.loadURL('http://127.0.0.1:17899/overlay');
    await sleep(800);
    const ovShot = async (name) => { ov.webContents.invalidate(); await sleep(400); fs.writeFileSync(path.join(out, `${name}.png`), (await ov.webContents.capturePage(undefined, { stayHidden: true })).toPNG()); };
    // 結果が増えても対戦カードの位置が動かないこと（先取制は最初から全試合分の枠を確保）
    await sleep(800);
    const cardTop = () => ov.webContents.executeJavaScript("Math.round(document.querySelector('#match').getBoundingClientRect().top)");
    const top0 = await cardTop();
    await ovShot('11h0-obs-first-to-empty');
    actions.result(1);
    await sleep(800);
    const top1 = await cardTop();
    if (top0 !== top1) errors.push(`結果が入ると対戦カードが動く: ${top0} → ${top1}`);
    actions.undo();
    for (const w of [1, 1, 1, 1, 2, 1, 1, 1, 1, 1]) actions.result(w); // 9-1
    if (!engine.data.current || engine.data.current.bonus !== 30000000) errors.push('特別ルールが自動発動していない');
    await view('dash'); await sleep(1500); await shot('11g-dash-bonus');
    await view('overlay'); await sleep(2500); await shot('11h-overlay-bonus');
    await sleep(1200); await ovShot('11h2-obs-bonus');
    actions.result(2); // 大逆転
    await sleep(1500); await ovShot('11h3-obs-winner');
    const wt = await ov.webContents.executeJavaScript("[document.querySelector('#wintelop').hidden, document.querySelector('#wl').textContent, document.querySelector('#match').textContent]");
    if (wt[0] || !/勝者/.test(wt[1])) errors.push('配信画面に勝者テロップが出ていない: ' + JSON.stringify(wt));
    // 「現在の対戦」の部分ごとの大きさが、配信画面（編集モードでない）にも反映されること
    await actions.updateSettings({ overlay: { parts: { round: 1.9, card: 0.65 } } });
    await sleep(800);
    const zooms = await ov.webContents.executeJavaScript("[getComputedStyle(document.querySelector('#round')).zoom, getComputedStyle(document.querySelector('#match')).zoom]");
    if (Number(zooms[0]) !== 1.9 || Number(zooms[1]) !== 0.65) errors.push('部分ごとの大きさが配信画面に反映されない: ' + JSON.stringify(zooms));
    await ovShot('11h4-obs-parts');
    await actions.updateSettings({ overlay: { parts: { round: 1, card: 1 } } });
    // オーバーレイの版：古い版のページは読み込み直される
    const build = await ov.webContents.executeJavaScript('BUILD');
    if (!/^[0-9a-f]{12}$/.test(build)) errors.push('オーバーレイの版が埋め込まれていない: ' + build);
    ov.destroy();
    if (engine.data.history[0].winSide !== 1) errors.push('特別ルールの 1 本で逆転していない');
    await view('dash'); await sleep(1200); await shot('11i-dash-bonus-result');
    await actions.updateSettings({ bonus: { enabled: false } });

    // ゲーム候補・ルーレット
    await actions.updateSettings({ firstTo: 1, games: { list: ['スマブラ', 'スト6', '鉄拳8', 'ギルティギア'], every: 3, order: 'random' } });
    actions.pickGame('スマブラ');
    await view('dash'); await sleep(1200); await shot('11j-dash-gamebar');
    actions.spinGame();
    await sleep(700); await shot('11k-dash-roulette-spin');
    await sleep(2200); await shot('11l-dash-roulette-done');
    if (engine.data.game === 'スマブラ') errors.push('ルーレットでゲームが替わっていない');
    await sleep(2500);
    await actions.updateSettings({ firstTo: 1 });
    await actions.updateSettings({ teamSize: 2, hostPlay: 'always', mode: 'winner' });

    // 協力プレイ（ソウル系 3人PT）
    await actions.updateSettings({ format: 'coop', coop: { preset: 'souls' } });
    actions.setTarget('忌み鬼マルギット');
    actions.coopEnd('wipe');
    const guest = engine.data.party.guests[0];
    actions.coopDeath(guest);
    await view('dash'); await shot('12-dash-coop');
    await view('overlay'); await sleep(800); await shot('13-overlay-coop');
    // 地球防衛軍 4人PT
    await actions.updateSettings({ coop: { preset: 'edf' } });
    actions.coopRefill();
    actions.setTarget('M1 大侵略');
    actions.coopEnd('clear');
    await view('dash'); await shot('14-dash-edf');
    await view('format'); await shot('15-format-coop');
    await view('history'); await shot('16-history-coop');

    // わんコメ連携（仮のわんコメフォルダにプラグインを入れ、わんコメの代わりに呼び出す）
    const pluginDir = actions.ocInstall();
    const plugin = require(path.join(pluginDir, 'plugin.js'));
    plugin.init();
    const c = (id, userId, name, comment) => ({ service: 'youtube', data: { id, userId, name, comment, timestamp: String(Date.now()) } });
    await view('overlay'); await sleep(800);
    plugin.subscribe('comments', { comments: [c('oc1', 'UC_oc1', 'わんコメ太郎', '!参加'), c('oc2', 'UC_oc2', 'わんコメ花子', '!参加 hanako_01')] });
    await sleep(1200); await shot('17-overlay-notice');
    await view('settings'); await sleep(300); await shot('18-settings-onecomme');
    await view('dash'); await shot('19-dash-onecomme');
    // 新しい投稿候補で通知音が鳴る（回数で確認）
    const chimes0 = await win.webContents.executeJavaScript('window.chimeCount || 0');
    plugin.subscribe('comments', { comments: [c('oc3', 'UC_oc3', 'わんコメ次郎', '!参加 jiro_3')] });
    await sleep(800);
    const chimes1 = await win.webContents.executeJavaScript('window.chimeCount || 0');
    if (chimes1 <= chimes0) throw new Error('新しい投稿候補で通知音が鳴っていない');
    // 配信者が投稿候補をコピーしてチャットに貼った → わんコメ経由で流れてきたら候補から消える
    const pasted = await win.webContents.executeJavaScript(`document.querySelector('#candList .ct') && document.querySelector('#candList .ct').textContent`);
    const before = await win.webContents.executeJavaScript(`document.querySelectorAll('#candList li:not(.empty)').length`);
    plugin.subscribe('comments', { comments: [{ service: 'youtube', data: { id: 'oc-host', userId: 'UC_host', name: '配信者', comment: pasted, isOwner: true, timestamp: String(Date.now()) } }] });
    await sleep(800);
    const after = await win.webContents.executeJavaScript(`document.querySelectorAll('#candList li:not(.empty)').length`);
    if (after !== before - 1) throw new Error(`貼り付け後に候補が消えていない: ${before} → ${after}`);
    await shot('20-dash-pasted');
    plugin.destroy();

    // 起動時のセットアップ：新たにセットアップ → 対戦ゲーム → 指定したプレイヤー → 2 人・ゲーム・10先 → レイアウトは今はしない
    const js = (code) => win.webContents.executeJavaScript(code);
    const click = (sel) => js(`document.querySelector('${sel}').click()`);
    await view('dash');
    await js('openWizard("start")');
    await sleep(1300); await shot('21a-wizard-start');
    await click('#wiz [data-wz="new"]'); await sleep(1300); await shot('21b-wizard-genre');
    await click('#wiz [data-genre="versus"]'); await sleep(1300); await shot('21c-wizard-entry');
    await click('#wiz [data-entry="fixed"]');
    await js(`(() => {
      document.querySelector('#wzP1').value = '';
      document.querySelector('#wzP1host').checked = true; document.querySelector('#wzP1host').dispatchEvent(new Event('change'));
      document.querySelector('#wzP2host').checked = false;
      document.querySelector('#wzP2').value = 'すみ'; document.querySelector('#wzP2id').value = 'sumi';
      document.querySelector('#wzFGame').value = 'スト6'; document.querySelector('#wzFirstTo').value = '10';
    })()`);
    await sleep(1300); await shot('21d-wizard-fixed');
    await js(`document.querySelector('#wzFixed').requestSubmit()`);
    await sleep(1300); await shot('21e-wizard-layout');
    if (engine.data.entry !== 'fixed' || !engine.data.current || engine.teamName(engine.data.current.teams[1]) !== 'すみ' || engine.settings.firstTo !== 10 || engine.data.game !== 'スト6') {
      errors.push('セットアップ（指定したプレイヤー）が反映されていない');
    }
    await click('#wiz [data-layout="no"]'); await sleep(1300); await shot('21f-wizard-later');
    await click('#wiz [data-wzclose]'); await sleep(1300); await shot('21g-dash-fixed');
    if (await js(`document.querySelector('#wiz').open`)) errors.push('セットアップ画面が閉じない');

    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ ok: true, errors }, null, 2));
  } catch (e) {
    fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ ok: false, error: String(e && e.stack || e), errors }, null, 2));
  }
  app.quit();
};
