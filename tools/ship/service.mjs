// The ship data service on http://127.0.0.1:4190: reads Star Citizen's local telemetry (read-only) and serves
//   /        the full ship page            /test    the same with made-up data
//   /mfd     one MFD page (?page=ship)     /values  the short list FoxVox reads
//   /stream  live data for the pages       /health
// The bindings editor (server.mjs) and the MFD charts watcher both start it: the first one gets the port, the other
// waits and takes over if the first one closes. SC_SHIP_PORT changes the port; "off" turns the service off.
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inGame } from '../game-paths.mjs';
import { follow } from './gamelog.mjs';
import { values } from './values.mjs';
import { createCollision } from './collision.mjs';
import { loadSchema, makeDecoder, ROOT } from './schema.mjs';
import * as test from './testdata.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'web');
export const SHIP_PORT = process.env.SC_SHIP_PORT === 'off' ? 0 : Number(process.env.SC_SHIP_PORT || 4190);
const OFF = { ok: false, text: 'Connecting to the game' };
const unescapeXml = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** Is our ship data service (this program or another part of the app) answering on the port? */
export function serviceRunning(port = SHIP_PORT) {
  // Not fetch(): it refuses port 4190 ("bad port").
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health', timeout: 2000 }, res => {
      let text = '';
      res.setEncoding('utf8'); res.on('data', d => { text += d; }); res.on('error', () => resolve(false));
      res.on('end', () => { try { resolve(JSON.parse(text).app === 'sc-ship-data'); } catch { resolve(false); } });
    });
    req.on('timeout', () => req.destroy()); req.on('error', () => resolve(false));
  });
}

/**
 * target(): the active game folder, { root, attributes } (read again on every connection attempt).
 * @param {{ target: () => { root: string, attributes: string }, dataDir: string, port?: number, log?: (text: string) => void }} o
 */
export function startShipService({ target, dataDir, port = SHIP_PORT, log = _text => {} }) {
  if (!port) return { hosting: () => false, stop() {} };
  const clients = new Set();
  let game = null, connecting = false, retry = null, status = OFF, latest = null, events = [], lastSent = 0, lastPoll = 0, lastFrame = 0;
  let gameLog = null, decoder = null, stopped = false, hosting = false, takeover = null, collision = createCollision(), impact = null;

  const write = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  const push = (event, data) => { for (const c of clients) write(c, event, data); };
  const say = (ok, text) => { if (status.ok !== ok || status.text !== text) { status = { ok, text }; push('status', status); } };
  // The game connection is held while a page is open or FoxVox (/values) asked within the last 10 seconds.
  const wanted = () => !stopped && (clients.size > 0 || Date.now() - lastPoll < 10000);
  const followLog = root => {
    if (gameLog?.root === root) return;
    gameLog?.stop();
    gameLog = { root, ...follow(inGame(root, 'Game.log'), s => push('log', s)) };
  };
  const wake = () => { try { followLog(target().root); } catch (e) { say(false, e.message); } connect(); };
  const logState = () => gameLog?.state() ?? null;
  function drop() { const g = game; game = null; g?.destroy(); latest = null; collision = createCollision(); impact = null; }
  function lost(text) {
    drop(); say(false, text); clearTimeout(retry);
    retry = wanted() ? setTimeout(() => { retry = null; wake(); }, 3000) : null;
  }
  function rest() {
    if (wanted()) return;
    gameLog?.stop(); gameLog = null; clearTimeout(retry); retry = null;
    drop(); status = OFF;
  }

  async function connect() {
    if (game || connecting || retry || !wanted()) return;
    connecting = true;
    try {
      const { root, attributes } = target();
      let xml; try { xml = await fs.promises.readFile(attributes, 'utf8'); } catch { return lost('Game settings file not found'); }
      const pass = /name="GameTelemetryPassphrase" value="([^"]*)"/.exec(xml)?.[1];
      if (!pass) return lost('Turn on Game Telemetry in the game options');
      const session = http2.connect('http://127.0.0.1:2942');
      const up = await new Promise(resolve => { session.once('connect', () => resolve(true)); session.once('error', () => resolve(false)); });
      if (!up) { session.destroy(); return lost('Game telemetry is not running. Start the game with Game Telemetry on'); }
      // The layout is read only once the game answers: it comes from the exe of the game that is running.
      try { decoder = makeDecoder(await loadSchema(inGame(root, 'Bin64', 'StarCitizen.exe'), path.join(dataDir, 'ship', 'schema.json'))); }
      catch (e) { session.destroy(); return lost('Could not read the telemetry layout: ' + e.message); }
      if (!wanted()) { session.destroy(); return; }
      stream(session, unescapeXml(pass));
    } finally { connecting = false; }
  }

  function stream(g, pass) {
    game = g;
    const mine = f => (...a) => { if (game === g) f(...a); };
    g.on('error', mine(() => lost('The game closed the connection'))); g.on('close', mine(() => lost('The game closed the connection')));
    const r = g.request({ ':method': 'POST', ':path': '/sc.game.telemetry.v1.GameTelemetryService/TelemetryStream', 'content-type': 'application/grpc', te: 'trailers', authorization: 'Bearer ' + pass });
    const ended = mine(h => {
      const code = h['grpc-status'];
      if (code && code !== '0') lost(code === '16' ? 'The game did not accept the telemetry passphrase' : `The game ended the stream (code ${code})`);
    });
    r.on('response', mine(h => { ended(h); if (game) say(true, 'Connected, waiting for you to be in the game'); }));
    r.on('trailers', ended); r.on('error', mine(() => lost('The stream stopped'))); r.on('end', mine(() => lost('The stream ended')));
    let buf = Buffer.alloc(0);
    r.on('data', mine(d => {
      buf = Buffer.concat([buf, d]);
      let frame = null;
      while (buf.length >= 5) {
        const size = buf.readUInt32BE(1);
        if (size > 4e6) return lost('Unexpected data');
        if (buf.length < 5 + size) break;
        try { frame = decoder(buf.subarray(5, 5 + size), ROOT); } catch { return lost('Could not read the data (did a game update change it?)'); }
        buf = buf.subarray(5 + size);
        if (frame.events) events.push(...frame.events.events);
      }
      if (!frame) return;
      latest = frame; lastFrame = Date.now(); impact = collision(frame, lastFrame); say(true, 'Live');
      if (lastFrame - lastSent >= 95 || events.length) { lastSent = lastFrame; push('frame', { at: lastFrame, events, frame }); events = []; }
    }));
    r.end(Buffer.alloc(5));
  }

  function testStream(req, res) {
    const start = Date.now(), first = test.LOOP / 6 * (Number(new URL(req.url, 'http://x').searchParams.get('scene')) || 0);
    let was = -1, wasLog = '';
    const tick = () => {
      const t = first + (Date.now() - start) / 1000, n = test.scene(t), fresh = n !== was, l = test.log(t, start);
      was = n;
      if (fresh) write(res, 'status', { ok: true, text: test.label(t) });
      if (JSON.stringify(l) !== wasLog) { wasLog = JSON.stringify(l); write(res, 'log', l); }
      write(res, 'frame', { at: Date.now(), events: fresh ? test.happened(n) : [], frame: test.frame(t) });
    };
    tick();
    const timer = setInterval(tick, 100);
    req.on('close', () => clearInterval(timer));
  }

  const file = name => fs.readFileSync(path.join(WEB, name), 'utf8');
  const server = http.createServer((req, res) => {
    const reply = (type, text) => { res.setHeader('Content-Type', type + '; charset=utf-8'); res.end(text); };
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if (req.headers.host !== '127.0.0.1:' + port || (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate') || req.method !== 'GET') {
      res.writeHead(403); return res.end('Only this PC may read this page.');
    }
    const { pathname } = new URL(req.url, 'http://127.0.0.1');
    try {
      if (pathname === '/') return reply('text/html', file('ship.html'));
      if (pathname === '/test') return reply('text/html', file('ship.html').replace("EventSource('/stream')", "EventSource('/test-stream')").replace('<title>Ship', '<title>TEST - Ship'));
      if (pathname === '/mfd') return reply('text/html', file('mfd.html'));
      if (pathname === '/mfd.js') return reply('text/javascript', file('mfd.js'));
      if (pathname === '/health') return reply('application/json', JSON.stringify({ app: 'sc-ship-data' }));
    } catch (e) { res.writeHead(500); return res.end(e.message); }
    if (pathname === '/values') { lastPoll = Date.now(); wake(); return reply('text/plain', values(Date.now() - lastFrame < 3000 ? latest : null, logState(), impact)); }
    if (pathname === '/test-stream' || pathname === '/stream') res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    if (pathname === '/test-stream') return testStream(req, res);
    if (pathname === '/stream') {
      clients.add(res); wake(); write(res, 'status', status);
      if (latest) write(res, 'frame', { at: Date.now(), events: [], frame: latest });
      write(res, 'log', logState());
      req.on('close', () => { clients.delete(res); rest(); });
      return;
    }
    res.writeHead(404); res.end();
  });
  server.on('listening', () => { hosting = true; log(`Ship page: http://127.0.0.1:${port}`); });
  server.on('error', e => {
    if (!hosting && !stopped) takeover = setTimeout(listen, 3000); // another part of the app has it; take over when it closes
    if (/** @type {any} */ (e).code !== 'EADDRINUSE') log('Ship data: ' + e.message);
  });
  const listen = () => { if (!stopped) server.listen(port, '127.0.0.1'); };
  listen();
  const resting = setInterval(rest, 2000);
  return {
    hosting: () => hosting,
    stop() { stopped = true; clearTimeout(takeover); clearInterval(resting); rest(); server.close(); server.closeAllConnections(); },
  };
}
