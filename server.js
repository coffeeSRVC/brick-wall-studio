// Bot Shooter online server.
// Serves the game (index.html) and passes player moves and chat between computers.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const GAME_FILE = path.join(__dirname, 'index.html');
const MAX_MSG = 8 * 1024;            // biggest message we accept (bytes)
const MAX_ROOMS_PER_PLAYER = 4;
const ROOM_NAME = /^[a-z0-9][a-z0-9_.-]{0,47}$/;

// ---- web page ----
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/' || url === '/index.html') {
    fs.readFile(GAME_FILE, (err, data) => {
      if (err) { res.writeHead(500); res.end('Game file missing'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } else if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok');
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
  }
});

// ---- rooms ----
// rooms: name -> Map(playerId -> socket)
const rooms = new Map();
let nextId = 1;

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function peersOf(name) {
  const r = rooms.get(name); if (!r) return [];
  return [...r.values()].map(ws => ({ id: ws.id, p: ws.pres.get(name) || {} }));
}
function broadcastPeers(name) {
  const r = rooms.get(name); if (!r) return;
  const list = peersOf(name);
  for (const ws of r.values()) send(ws, { t: 'peers', r: name, list });
}
function joinRoom(ws, name) {
  if (!ROOM_NAME.test(name) || ws.rooms.has(name)) return;
  if (ws.rooms.size >= MAX_ROOMS_PER_PLAYER + 1) return;
  if (!rooms.has(name)) rooms.set(name, new Map());
  rooms.get(name).set(ws.id, ws);
  ws.rooms.add(name);
  broadcastPeers(name);
}
function leaveRoom(ws, name) {
  const r = rooms.get(name); if (!r) return;
  r.delete(ws.id); ws.rooms.delete(name); ws.pres.delete(name);
  if (r.size === 0) rooms.delete(name); else broadcastPeers(name);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MSG });
wss.on('connection', ws => {
  ws.id = 'p' + (nextId++).toString(36) + Math.random().toString(36).slice(2, 6);
  ws.rooms = new Set(); ws.pres = new Map(); ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  send(ws, { t: 'hello', id: ws.id });
  joinRoom(ws, 'lobby');

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.r !== 'string') return;
    if (m.t === 'join') joinRoom(ws, m.r);
    else if (m.t === 'leave' && m.r !== 'lobby') leaveRoom(ws, m.r);
    else if (m.t === 'pres' && ws.rooms.has(m.r) && m.p && typeof m.p === 'object') {
      ws.pres.set(m.r, m.p);
      const r = rooms.get(m.r);
      for (const other of r.values()) if (other !== ws) send(other, { t: 'pres', r: m.r, id: ws.id, p: m.p });
    }
  });
  ws.on('close', () => { for (const name of [...ws.rooms]) leaveRoom(ws, name); });
});

// Drop players whose connection has died.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false; ws.ping();
  }
}, 25000);

server.listen(PORT, () => console.log('Bot Shooter running on port ' + PORT));
