// Kartofolie — réseau.
// Deux modes, même protocole :
//  - serveur : WebSocket vers server.js (quand le jeu est servi par Node)
//  - direct  : connexion entre navigateurs (WebRTC via PeerJS), le créateur du salon
//              fait office de serveur. Utilisé sur un hébergement statique (GitHub Pages).

const PREFIX = 'kartofolie-v1-';
const MAX_PLAYERS = 8;
const COLORS = ['#e63946', '#2a9df4', '#ffd23f', '#3ddc84', '#b36bff', '#ff8c42', '#ff6fb5', '#f1f1f1'];
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
const randomCode = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join('');

function pickItem(rank, n) {
  const f = n > 1 ? (rank - 1) / (n - 1) : 0.5;
  const r = Math.random();
  if (f < 0.34) return r < 0.5 ? 'oil' : r < 0.8 ? 'turbo' : 'rocket';
  if (f < 0.67) return r < 0.34 ? 'oil' : r < 0.67 ? 'turbo' : 'rocket';
  return r < 0.1 ? 'oil' : r < 0.55 ? 'turbo' : 'rocket';
}

// Logique d'un salon, exécutée dans le navigateur de l'hôte (même règles que server.js)
class Room {
  constructor(code) {
    this.code = code; this.players = new Map(); this.host = null; this.state = 'lobby';
    this.results = []; this.boxes = {}; this.hid = 0; this.nextId = 1;
  }
  list() { return [...this.players.values()].map(p => ({ id: p.id, name: p.name, color: p.color })); }
  broadcast(obj, except) { for (const p of this.players.values()) if (p.id !== except) p.send(obj); }
  join(name, send) {
    if (this.state !== 'lobby') { send({ t: 'err', msg: 'Une course est en cours dans ce salon. Réessaie dans un instant.' }); return null; }
    if (this.players.size >= MAX_PLAYERS) { send({ t: 'err', msg: 'Ce salon est complet (8 joueurs).' }); return null; }
    const used = new Set([...this.players.values()].map(p => p.color));
    const p = { id: this.nextId++, name: String(name || '').trim().slice(0, 14) || 'Pilote', color: COLORS.find(c => !used.has(c)) || COLORS[0], send, seen: Date.now() };
    this.players.set(p.id, p);
    if (!this.host) this.host = p.id;
    send({ t: 'joined', id: p.id, room: this.code, host: this.host, players: this.list() });
    this.broadcast({ t: 'players', players: this.list(), host: this.host }, p.id);
    return p.id;
  }
  leave(id) {
    if (!this.players.delete(id)) return;
    this.broadcast({ t: 'players', players: this.list(), host: this.host });
  }
  handle(id, m) {
    const me = this.players.get(id);
    if (!me || !m || typeof m.t !== 'string') return;
    me.seen = Date.now();
    switch (m.t) {
      case 'ping': me.send({ t: 'pong' }); break;
      case 'start': {
        if (this.host !== id || this.state !== 'lobby') return;
        this.state = 'race'; this.results = []; this.boxes = {};
        const slots = {};
        [...this.players.keys()].sort(() => Math.random() - 0.5).forEach((pid, i) => { slots[pid] = i; });
        this.broadcast({ t: 'go', slots });
        break;
      }
      case 's':
        if (this.state === 'race' && Array.isArray(m.d) && m.d.length <= 8) this.broadcast({ t: 's', id, d: m.d }, id);
        break;
      case 'box': {
        const i = m.i | 0;
        if (this.state !== 'race' || i < 0 || i > 63) return;
        const now = Date.now();
        if (this.boxes[i] > now) return;
        this.boxes[i] = now + 4800;
        this.broadcast({ t: 'box', i });
        me.send({ t: 'got', item: pickItem(m.rank | 0, this.players.size) });
        break;
      }
      case 'drop':
        if (this.state !== 'race' || (m.k !== 'oil' && m.k !== 'rocket')) return;
        this.broadcast({ t: 'drop', id: ++this.hid, owner: id, k: m.k, x: +m.x || 0, z: +m.z || 0, a: +m.a || 0, idx: m.idx | 0 });
        break;
      case 'hit':
        if (this.state === 'race') this.broadcast({ t: 'rm', id: m.id | 0 });
        break;
      case 'finish':
        if (this.state !== 'race' || this.results.some(r => r.id === id)) return;
        this.results.push({ id, name: me.name, color: me.color, time: Math.max(0, +m.time || 0) });
        this.broadcast({ t: 'fin', results: this.results });
        break;
      case 'lobby':
        if (this.host !== id || this.state !== 'race') return;
        this.state = 'lobby';
        this.broadcast({ t: 'lobby' });
        break;
    }
  }
}

// ───────────── mode serveur (WebSocket) ─────────────
function wsLink(name, room, h, onUnreachable) {
  const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
  let opened = false, closed = false;
  const ping = setInterval(() => api.send({ t: 'ping' }), 20000);
  const api = {
    send(o) { if (ws.readyState === 1) ws.send(JSON.stringify(o)); },
    close() { closed = true; clearInterval(ping); try { ws.close(); } catch {} },
  };
  ws.onopen = () => { opened = true; api.send({ t: 'join', name, room }); };
  ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } h.onMsg(m); };
  ws.onclose = () => {
    if (closed) return;
    clearInterval(ping); closed = true;
    if (!opened && onUnreachable) onUnreachable(); else h.onClose();
  };
  return api;
}

// ───────────── mode direct (WebRTC) ─────────────
function loadPeer() {
  if (window.Peer) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = './vendor/peerjs.min.js'; s.onload = res; s.onerror = rej;
    document.head.append(s);
  });
}

function p2pLink(name, room, h) {
  const code = cleanCode(room) || randomCode();
  let dead = false, peer = null, conn = null, roomObj = null, selfId = null, timer = null, lastSeen = 0;
  const api = {
    send(o) {
      if (dead) return;
      if (roomObj) roomObj.handle(selfId, o);
      else if (conn && conn.open) conn.send(o);
    },
    close() { dead = true; clearInterval(timer); try { peer && peer.destroy(); } catch {} },
  };
  const end = () => { if (dead) return; api.close(); h.onClose(); };

  function asHost() {
    const p = peer = new window.Peer(PREFIX + code);
    p.on('open', () => {
      if (dead) return;
      roomObj = new Room(code);
      selfId = roomObj.join(name, m => queueMicrotask(() => { if (!dead) h.onMsg(m); }));
      // retire les joueurs dont on n'a plus de nouvelles
      timer = setInterval(() => {
        const now = Date.now();
        for (const pl of [...roomObj.players.values()]) if (pl.id !== selfId && now - pl.seen > 12000) roomObj.leave(pl.id);
      }, 3000);
    });
    p.on('connection', c => {
      let pid = null;
      c.on('data', m => {
        if (dead || !roomObj || !m || typeof m.t !== 'string') return;
        if (m.t === 'join') {
          if (pid !== null) return;
          pid = roomObj.join(m.name, o => { if (c.open) c.send(o); });
          if (pid === null) setTimeout(() => { try { c.close(); } catch {} }, 800);
        } else if (pid !== null) roomObj.handle(pid, m);
      });
      c.on('close', () => { if (pid !== null && roomObj) roomObj.leave(pid); pid = null; });
      c.on('error', () => {});
    });
    p.on('disconnected', () => { if (!dead) try { p.reconnect(); } catch {} });
    p.on('error', e => {
      if (dead || peer !== p) return;
      if (e.type === 'unavailable-id' && !roomObj) { try { p.destroy(); } catch {} asClient(false); }
      else if (!roomObj) end();
    });
  }

  function asClient(mayHost) {
    const p = peer = new window.Peer();
    let wait = null;
    p.on('open', () => {
      if (dead) return;
      conn = p.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      wait = setTimeout(() => { if (!conn.open) end(); }, 20000);
      conn.on('open', () => {
        clearTimeout(wait);
        lastSeen = Date.now();
        conn.send({ t: 'join', name });
        timer = setInterval(() => {
          if (conn.open) conn.send({ t: 'ping' });
          if (Date.now() - lastSeen > 12000) end();
        }, 3000);
      });
      conn.on('data', m => { lastSeen = Date.now(); if (!dead && m && m.t !== 'pong') h.onMsg(m); });
      conn.on('close', end);
      conn.on('error', () => {});
    });
    p.on('error', e => {
      if (dead || peer !== p) return;
      clearTimeout(wait);
      if (e.type === 'peer-unavailable' && mayHost) { try { p.destroy(); } catch {} asHost(); }
      else end();
    });
  }

  loadPeer().then(() => { if (dead) return; if (cleanCode(room)) asClient(true); else asHost(); }, end);
  return api;
}

// Ouvre la liaison. h = { onMsg(message), onClose() }. Renvoie { send(objet), close() }.
export function openLink(name, room, h) {
  const params = new URLSearchParams(location.search);
  const direct = params.has('p2p') || location.hostname.endsWith('github.io') || location.protocol === 'file:';
  let impl;
  const start = () => { impl = p2pLink(name, room, h); };
  if (direct) start();
  else impl = wsLink(name, room, h, start); // pas de serveur de jeu à cette adresse : mode direct
  return { send: o => impl.send(o), close: () => impl.close() };
}
