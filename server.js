// Kartofolie — serveur : fichiers statiques + salons WebSocket
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const VENDOR = path.join(__dirname, 'node_modules', 'three', 'build');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const MAX_PLAYERS = 8;
const COLORS = ['#e63946', '#2a9df4', '#ffd23f', '#3ddc84', '#b36bff', '#ff8c42', '#ff6fb5', '#f1f1f1'];

const server = http.createServer((req, res) => {
  let u;
  try { u = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400).end(); return; }
  if (u === '/') u = '/index.html';
  let base = PUBLIC;
  if (u.startsWith('/vendor/')) { base = VENDOR; u = u.slice(7); }
  const file = path.join(base, u);
  if (!file.startsWith(base + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Introuvable'); return; }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
});

const rooms = new Map();
let nextId = 1;

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join(''); } while (rooms.has(c));
  return c;
}
function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(room, obj, except) {
  const s = JSON.stringify(obj);
  for (const p of room.players.values()) if (p !== except && p.ws.readyState === 1) p.ws.send(s);
}
function playerList(room) {
  return [...room.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color }));
}
function pickItem(rank, n) {
  const f = n > 1 ? (rank - 1) / (n - 1) : 0.5;
  const r = Math.random();
  if (f < 0.34) return r < 0.5 ? 'oil' : r < 0.8 ? 'turbo' : 'rocket';
  if (f < 0.67) return r < 0.34 ? 'oil' : r < 0.67 ? 'turbo' : 'rocket';
  return r < 0.1 ? 'oil' : r < 0.55 ? 'turbo' : 'rocket';
}

const wss = new WebSocketServer({ server, maxPayload: 4096 });

wss.on('connection', ws => {
  let me = null, room = null;

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 'join') {
      if (me) return;
      const name = String(m.name || '').trim().slice(0, 14) || 'Pilote';
      let code = String(m.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (!code) code = newCode();
      let r = rooms.get(code);
      if (!r) {
        r = { code, players: new Map(), host: null, state: 'lobby', results: [], boxes: {}, hid: 0 };
        rooms.set(code, r);
      }
      if (r.state !== 'lobby') return send(ws, { t: 'err', msg: 'Une course est en cours dans ce salon. Réessaie dans un instant.' });
      if (r.players.size >= MAX_PLAYERS) return send(ws, { t: 'err', msg: 'Ce salon est complet (8 joueurs).' });
      const used = new Set([...r.players.values()].map(p => p.color));
      me = { id: nextId++, name, color: COLORS.find(c => !used.has(c)) || COLORS[0], ws };
      room = r;
      room.players.set(me.id, me);
      if (!room.host) room.host = me.id;
      send(ws, { t: 'joined', id: me.id, room: code, host: room.host, players: playerList(room) });
      broadcast(room, { t: 'players', players: playerList(room), host: room.host }, me);
      return;
    }
    if (!me) return;

    switch (m.t) {
      case 'start': {
        if (room.host !== me.id || room.state !== 'lobby') return;
        room.state = 'race';
        room.results = [];
        room.boxes = {};
        const slots = {};
        [...room.players.keys()].sort(() => Math.random() - 0.5).forEach((id, i) => { slots[id] = i; });
        broadcast(room, { t: 'go', slots });
        break;
      }
      case 's':
        if (room.state === 'race' && Array.isArray(m.d) && m.d.length <= 8) broadcast(room, { t: 's', id: me.id, d: m.d }, me);
        break;
      case 'box': {
        const i = m.i | 0;
        if (room.state !== 'race' || i < 0 || i > 63) return;
        const now = Date.now();
        if (room.boxes[i] > now) return;
        room.boxes[i] = now + 4800;
        broadcast(room, { t: 'box', i });
        send(ws, { t: 'got', item: pickItem(m.rank | 0, room.players.size) });
        break;
      }
      case 'drop':
        if (room.state !== 'race' || (m.k !== 'oil' && m.k !== 'rocket')) return;
        broadcast(room, { t: 'drop', id: ++room.hid, owner: me.id, k: m.k, x: +m.x || 0, z: +m.z || 0, a: +m.a || 0, idx: m.idx | 0 });
        break;
      case 'hit':
        if (room.state === 'race') broadcast(room, { t: 'rm', id: m.id | 0 });
        break;
      case 'finish':
        if (room.state !== 'race' || room.results.some(r => r.id === me.id)) return;
        room.results.push({ id: me.id, name: me.name, color: me.color, time: Math.max(0, +m.time || 0) });
        broadcast(room, { t: 'fin', results: room.results });
        break;
      case 'lobby':
        if (room.host !== me.id || room.state !== 'race') return;
        room.state = 'lobby';
        broadcast(room, { t: 'lobby' });
        break;
    }
  });

  ws.on('close', () => {
    if (!me) return;
    room.players.delete(me.id);
    if (room.players.size === 0) { rooms.delete(room.code); return; }
    if (room.host === me.id) room.host = room.players.keys().next().value;
    broadcast(room, { t: 'players', players: playerList(room), host: room.host });
  });
  ws.on('error', () => {});
});

server.listen(PORT, () => {
  console.log(`\n  Kartofolie est lancé !\n`);
  console.log(`  Sur ce PC        : http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces()))
    for (const i of list) if (i.family === 'IPv4' && !i.internal) console.log(`  Réseau local     : http://${i.address}:${PORT}`);
  console.log('');
});
