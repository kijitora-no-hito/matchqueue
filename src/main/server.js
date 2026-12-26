'use strict';
// ローカル HTTP サーバ（127.0.0.1 のみ）。
//  /overlay        OBS ブラウザソース用の画面
//  /events         オーバーレイへの状態配信（Server-Sent Events）
//  /oauth/callback Google OAuth のリダイレクト先

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const OVERLAY_DIR = path.join(__dirname, '..', 'overlay');
// オーバーレイの版（内容のハッシュ）。OBS のブラウザソースは開きっぱなしなので、アプリを更新した後に
// 古いページが残らないよう、接続時に版を送り、違っていたらページ側で読み込み直す
function overlayBuild() {
  try { return require('node:crypto').createHash('sha1').update(fs.readFileSync(path.join(OVERLAY_DIR, 'overlay.html'))).digest('hex').slice(0, 12); } catch { return 'dev'; }
}
const BUILD = overlayBuild();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

class LocalServer {
  constructor({ getPublicState, onOAuthCallback, onOneComme }) {
    this.getPublicState = getPublicState;
    this.onOAuthCallback = onOAuthCallback;
    this.onOneComme = onOneComme;
    this.clients = new Set();
    this.port = null;
    this.error = null;
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.keepAlive = setInterval(() => { for (const c of this.clients) c.write(': ping\n\n'); }, 20000);
  }

  listen(port) {
    return new Promise((resolve) => {
      const onError = (e) => {
        this.error = e.code === 'EADDRINUSE' ? `ポート ${port} は他のアプリが使用中です` : e.message;
        this.port = null;
        resolve(false);
      };
      this.server.once('error', onError);
      this.server.listen(port, '127.0.0.1', () => {
        this.server.off('error', onError);
        this.port = port;
        this.error = null;
        resolve(true);
      });
    });
  }

  async restart(port) {
    if (port === this.port) return true;
    for (const c of this.clients) c.end();
    this.clients.clear();
    await new Promise((r) => (this.server.listening ? this.server.close(() => r()) : r()));
    return this.listen(port);
  }

  baseUrl() { return this.port ? `http://127.0.0.1:${this.port}` : null; }

  broadcast() {
    if (!this.clients.size) return;
    const msg = `data: ${JSON.stringify(this.getPublicState())}\n\n`;
    for (const c of this.clients) c.write(msg);
  }

  // オーバーレイに一時的なお知らせ（Bot の返信など）を出す
  notice(text) {
    const msg = `event: notice\ndata: ${JSON.stringify({ text })}\n\n`;
    for (const c of this.clients) c.write(msg);
  }

  readJson(req, limit = 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); }
      });
      req.on('error', reject);
    });
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;

    // わんコメのプラグインからの転送（トークン必須。ブラウザからは独自ヘッダ付きで送れない）
    const oc = p.match(/^\/onecomme\/(hello|comments)$/);
    if (oc) {
      if (req.method !== 'POST' || !this.onOneComme) { res.writeHead(405); res.end(); return; }
      try {
        const body = await this.readJson(req);
        const ok = this.onOneComme(oc[1], body, req.headers['x-matchqueue-token']);
        res.writeHead(ok ? 204 : 403);
      } catch {
        res.writeHead(400);
      }
      res.end();
      return;
    }

    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(`event: build\ndata: ${BUILD}\n\n`);
      res.write(`data: ${JSON.stringify(this.getPublicState())}\n\n`);
      this.clients.add(res);
      req.on('close', () => this.clients.delete(res));
      return;
    }

    if (p === '/oauth/callback') {
      let ok = false, message;
      try {
        await this.onOAuthCallback(url.searchParams);
        ok = true;
        message = 'YouTube との接続が完了しました。このタブを閉じて MatchQueue に戻ってください。';
      } catch (e) {
        message = `接続に失敗しました: ${e.message}`;
      }
      res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><title>MatchQueue</title><body style="font-family:sans-serif;padding:40px;background:#111;color:#eee"><h2>${ok ? '✔' : '✖'} MatchQueue</h2><p>${message.replace(/</g, '&lt;')}</p></body>`);
      return;
    }

    const file = p === '/overlay' || p === '/overlay/' ? 'overlay.html' : p.replace(/^\/(overlay\/)?/, '');
    if (/^[\w.-]+$/.test(file) && TYPES[path.extname(file)]) {
      fs.readFile(path.join(OVERLAY_DIR, file), (err, buf) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-cache' });
        res.end(file === 'overlay.html' ? buf.toString('utf8').split('__MQ_BUILD__').join(BUILD) : buf);
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }

  close() {
    clearInterval(this.keepAlive);
    for (const c of this.clients) c.end();
    this.server.close();
  }
}

module.exports = { LocalServer };
