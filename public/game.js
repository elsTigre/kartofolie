// Kartofolie — client : rendu 3D, physique du kart, réseau
import * as THREE from 'three';
import { openLink } from './net.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const angDiff = (a, b) => { let d = (a - b) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

// ───────────────────────── Constantes ─────────────────────────
const LAPS = 3;
const ROAD = 7.5;      // demi-largeur de la piste
const WALL = 12.4;     // distance du mur au centre
const MAX_SPEED = 34, BOOST_SPEED = 48, GRASS_SPEED = 15;
const ITEM_ICON = { turbo: '⚡', oil: '🛢️', rocket: '🚀' };

// ───────────────────────── Scène ─────────────────────────
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#8fd3ff');
scene.fog = new THREE.Fog('#8fd3ff', 180, 620);
const camera = new THREE.PerspectiveCamera(70, 1, 1, 1200);
scene.add(new THREE.HemisphereLight('#ffffff', '#5c8a4a', 1.5));
const sun = new THREE.DirectionalLight('#fff3d6', 2.2);
sun.position.set(80, 160, 40);
scene.add(sun);
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ───────────────────────── Circuit ─────────────────────────
const CP = [[-20, -130], [70, -130], [140, -105], [160, -40], [125, 15], [60, 25], [30, 70], [70, 120],
  [30, 160], [-50, 150], [-90, 95], [-70, 30], [-120, -20], [-150, -80], [-100, -128]];
const N = 520;
const curve = new THREE.CatmullRomCurve3(CP.map(p => new THREE.Vector3(p[0], 0, p[1])), true, 'centripetal');
const sp = curve.getSpacedPoints(N); sp.pop();
const PX = sp.map(p => p.x), PZ = sp.map(p => p.z);
const TX = [], TZ = [], NX = [], NZ = [];
for (let i = 0; i < N; i++) {
  const a = (i + N - 1) % N, b = (i + 1) % N;
  const dx = PX[b] - PX[a], dz = PZ[b] - PZ[a], l = Math.hypot(dx, dz);
  TX[i] = dx / l; TZ[i] = dz / l; NX[i] = TZ[i]; NZ[i] = -TX[i];
}
const trackAngle = i => Math.atan2(TX[i], TZ[i]);

function locate(x, z, hint, win = 14) {
  let best = hint, bd = Infinity;
  for (let k = -win; k <= win; k++) {
    const i = (hint + k + N) % N, dx = x - PX[i], dz = z - PZ[i], d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
const lateral = (x, z, i) => (x - PX[i]) * NX[i] + (z - PZ[i]) * NZ[i];

function strip(l1, y1, l2, y2, colFn, i0 = 0, i1 = N) {
  const pos = [], col = [], c = new THREE.Color();
  const v = (j, l, y) => [PX[j] + NX[j] * l, y, PZ[j] + NZ[j] * l];
  for (let i = i0; i < i1; i++) {
    const a = i % N, b = (i + 1) % N;
    const A = v(a, l1, y1), B = v(a, l2, y2), C = v(b, l1, y1), D = v(b, l2, y2);
    pos.push(...A, ...B, ...C, ...C, ...B, ...D);
    c.set(colFn(i));
    for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  scene.add(m);
  return m;
}

// sol, route, vibreurs, murs
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.MeshLambertMaterial({ color: '#63b34a' }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
strip(-WALL, 0.03, WALL, 0.03, i => (i >> 2) % 2 ? '#58a843' : '#6cbd52');
strip(-ROAD, 0.07, ROAD, 0.07, i => (i >> 3) % 2 ? '#4a4d57' : '#52555f');
strip(-0.2, 0.09, 0.2, 0.09, i => (i >> 1) % 3 === 0 ? '#e9e9e9' : '#4e515b');
for (const s of [-1, 1]) {
  strip(s * (ROAD - 0.9), 0.1, s * ROAD, 0.1, i => (i >> 1) % 2 ? '#e63946' : '#f4f4f4');
  strip(s * (WALL + 0.6), 0, s * (WALL + 0.6), 1.3, i => (i >> 2) % 2 ? '#2a6fdb' : '#f4f4f4');
}

// plaques turbo
const PADS = [Math.floor(N * 0.25), Math.floor(N * 0.72)];
for (const p of PADS) strip(-2.6, 0.12, 2.6, 0.12, i => (i % 2 ? '#ffb400' : '#ff5a1f'), p, p + 5);

// ligne de départ + arche
{
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const g = cv.getContext('2d');
  for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) { g.fillStyle = (x + y) % 2 ? '#111' : '#fff'; g.fillRect(x * 16, y * 16, 16, 16); }
  const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD * 2, 3), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv) }));
  line.rotation.x = -Math.PI / 2;
  const holder = new THREE.Group();
  holder.add(line); line.position.y = 0.13;
  const postM = new THREE.MeshLambertMaterial({ color: '#e63946' });
  for (const s of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 9, 0.8), postM);
    post.position.set(s * (ROAD + 1.5), 4.5, 0);
    holder.add(post);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD * 2 + 4, 2, 1), new THREE.MeshLambertMaterial({ color: '#ffd23f' }));
  beam.position.y = 9;
  holder.add(beam);
  holder.position.set(PX[0], 0, PZ[0]);
  holder.rotation.y = trackAngle(0);
  scene.add(holder);
}

// arbres
{
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spots = [];
  for (let t = 0; t < 4000 && spots.length < 260; t++) {
    const x = (rnd() - 0.5) * 620, z = (rnd() - 0.5) * 620;
    let ok = true;
    for (let i = 0; i < N; i += 2) { const dx = x - PX[i], dz = z - PZ[i]; if (dx * dx + dz * dz < 20 * 20) { ok = false; break; } }
    if (ok) spots.push([x, z, 0.8 + rnd() * 0.9]);
  }
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.7, 3, 6), new THREE.MeshLambertMaterial({ color: '#7a5230' }), spots.length);
  const leaves = new THREE.InstancedMesh(new THREE.ConeGeometry(3, 8, 7), new THREE.MeshLambertMaterial({ color: '#2f8f46' }), spots.length);
  const m = new THREE.Matrix4();
  spots.forEach(([x, z, s], i) => {
    m.makeScale(s, s, s).setPosition(x, 1.5 * s, z); trunks.setMatrixAt(i, m);
    m.makeScale(s, s, s).setPosition(x, 6.5 * s, z); leaves.setMatrixAt(i, m);
  });
  scene.add(trunks, leaves);
}

// caisses à objets
const boxMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ff00aa', emissiveIntensity: 0.6, flatShading: true, roughness: 0.3 });
const boxGeo = new THREE.IcosahedronGeometry(1, 0);
const boxes = [];
for (const f of [0.12, 0.37, 0.62, 0.86]) for (const l of [-4.5, -1.5, 1.5, 4.5]) {
  const i = Math.floor(N * f);
  const mesh = new THREE.Mesh(boxGeo, boxMat);
  const x = PX[i] + NX[i] * l, z = PZ[i] + NZ[i] * l;
  mesh.position.set(x, 1.4, z);
  scene.add(mesh);
  boxes.push({ x, z, mesh, off: 0 });
}

// ───────────────────────── Karts ─────────────────────────
function nameSprite(text) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const g = cv.getContext('2d');
  g.font = 'bold 38px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 7; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(text, 128, 32);
  g.fillStyle = '#fff'; g.fillText(text, 128, 32);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }));
  s.scale.set(5, 1.25, 1); s.position.y = 3.4;
  return s;
}

const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.4, 12).rotateZ(Math.PI / 2);
const darkM = new THREE.MeshLambertMaterial({ color: '#22242b' });
function makeKart(color, name) {
  const root = new THREE.Group(), inner = new THREE.Group();
  root.add(inner);
  const paint = new THREE.MeshLambertMaterial({ color });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); inner.add(m); return m; };
  add(new THREE.BoxGeometry(1.5, 0.45, 2.7), paint, 0, 0.6, 0);
  add(new THREE.BoxGeometry(1.0, 0.3, 0.9), paint, 0, 0.55, 1.6);
  add(new THREE.BoxGeometry(1.9, 0.12, 0.5), darkM, 0, 1.35, -1.3);
  add(new THREE.BoxGeometry(0.12, 0.6, 0.3), darkM, -0.7, 1.05, -1.3);
  add(new THREE.BoxGeometry(0.12, 0.6, 0.3), darkM, 0.7, 1.05, -1.3);
  for (const [x, z] of [[-0.95, 0.95], [0.95, 0.95], [-0.95, -0.95], [0.95, -0.95]]) add(wheelGeo, darkM, x, 0.45, z);
  // pilote : un petit robot
  add(new THREE.CylinderGeometry(0.4, 0.5, 0.8, 10), new THREE.MeshLambertMaterial({ color: '#dfe3ea' }), 0, 1.15, -0.3);
  add(new THREE.SphereGeometry(0.48, 14, 10), paint, 0, 1.9, -0.3);
  add(new THREE.BoxGeometry(0.7, 0.22, 0.3), new THREE.MeshBasicMaterial({ color: '#0b1020' }), 0, 1.93, 0.05);
  const antenna = add(new THREE.SphereGeometry(0.1, 6, 6), new THREE.MeshBasicMaterial({ color: '#ffd23f' }), 0, 2.55, -0.3);
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.3), darkM, 0, 2.4, -0.3);
  const flame = add(new THREE.ConeGeometry(0.4, 1.8, 8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ff9a1f' }), 0, 0.7, -2.2);
  flame.visible = false;
  const sparkM = new THREE.MeshBasicMaterial({ color: '#59c7ff' });
  const sparks = [add(new THREE.SphereGeometry(0.28, 6, 6), sparkM, -0.95, 0.25, -1.3), add(new THREE.SphereGeometry(0.28, 6, 6), sparkM, 0.95, 0.25, -1.3)];
  sparks.forEach(s => (s.visible = false));
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(1.7, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.28 }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.15;
  root.add(shadow);
  if (name) root.add(nameSprite(name));
  scene.add(root);
  void antenna;
  return { root, inner, flame, sparks, sparkM };
}
function dispose(k) { scene.remove(k.root); }

// ───────────────────────── État ─────────────────────────
let net = null, myId = 0, hostId = 0, roomCode = '', players = [];
let state = 'menu'; // menu | lobby | countdown | race | finished
let startAt = 0, results = [];
const me = { x: 0, z: 0, a: 0, speed: 0, idx: 0, lat: 0, lap: 0, item: null, boostT: 0, spinT: 0, driftDir: 0, charge: 0, lean: 0, kart: null, boxWait: 0 };
const remotes = new Map(); // id -> {kart, x,z,a, tx,tz,ta,ts, prog, flags}
const hazards = new Map(); // id -> {k, owner, x,z,a, idx, age, mesh}
const keys = {};
let driftPrev = false;

// ───────────────────────── Audio ─────────────────────────
let actx, engOsc, engGain;
function initAudio() {
  if (actx) return;
  try {
    actx = new AudioContext();
    engOsc = actx.createOscillator(); engOsc.type = 'sawtooth';
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    engGain = actx.createGain(); engGain.gain.value = 0;
    engOsc.connect(lp).connect(engGain).connect(actx.destination);
    engOsc.start();
  } catch { actx = null; }
}
function beep(freq, dur = 0.15, vol = 0.12, type = 'square') {
  if (!actx) return;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(vol, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
  o.connect(g).connect(actx.destination);
  o.start(); o.stop(actx.currentTime + dur);
}

// ───────────────────────── Réseau ─────────────────────────
const sendMsg = o => { if (net) net.send(o); };

function connect(name, room) {
  if (net) net.close();
  $('err').textContent = 'Connexion…';
  net = openLink(name, room, {
    onMsg,
    onClose() {
      net = null;
      if (state !== 'menu') { $('err').textContent = 'Connexion perdue (l\'hôte du salon est peut-être parti).'; leaveToMenu(); }
      else if ($('err').textContent === 'Connexion…') $('err').textContent = 'Impossible de rejoindre le salon. Vérifie ta connexion et réessaie.';
    },
  });
}
addEventListener('pagehide', () => { if (net) net.close(); });

function onMsg(m) {
  switch (m.t) {
    case 'err': $('err').textContent = m.msg; if (net) { net.close(); net = null; } if (state !== 'menu') leaveToMenu(); break;
    case 'joined':
      myId = m.id; roomCode = m.room; hostId = m.host; players = m.players;
      history.replaceState(null, '', '?room=' + roomCode + (params.has('p2p') ? '&p2p=1' : ''));
      $('err').textContent = '';
      showLobby();
      break;
    case 'players':
      players = m.players; hostId = m.host;
      for (const [id, r] of remotes) if (!players.some(p => p.id === id)) { dispose(r.kart); remotes.delete(id); }
      renderLobby(); renderBoard();
      break;
    case 'go': startRace(m.slots); break;
    case 's': {
      const r = remotes.get(m.id); if (!r) break;
      const d = m.d;
      r.tx = d[0]; r.tz = d[1]; r.ta = d[2]; r.ts = d[3]; r.prog = d[4]; r.flags = d[5];
      break;
    }
    case 'box': if (boxes[m.i]) { boxes[m.i].off = performance.now() + 5000; boxes[m.i].mesh.visible = false; } break;
    case 'got': me.item = m.item; beep(880, 0.1); setTimeout(() => beep(1320, 0.15), 100); break;
    case 'drop': addHazard(m); break;
    case 'rm': removeHazard(m.id); break;
    case 'fin': results = m.results; renderBoard(); break;
    case 'lobby': showLobby(); break;
  }
}

// ───────────────────────── Interface ─────────────────────────
function show(id, on) { $(id).classList.toggle('hidden', !on); }
function leaveToMenu() {
  state = 'menu';
  show('menu', true); show('lobby', false); show('hud', false); show('board', false);
  clearRace();
}
function clearRace() {
  for (const r of remotes.values()) dispose(r.kart);
  remotes.clear();
  for (const id of [...hazards.keys()]) removeHazard(id);
  if (me.kart) { dispose(me.kart); me.kart = null; }
  if (engGain) engGain.gain.value = 0;
}
function showLobby() {
  state = 'lobby';
  clearRace();
  show('menu', false); show('hud', false); show('board', false); show('lobby', true);
  renderLobby();
}
function renderLobby() {
  $('code').textContent = roomCode;
  const ul = $('players'); ul.textContent = '';
  for (const p of players) {
    const li = document.createElement('li');
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = p.color;
    const nm = document.createElement('span'); nm.textContent = p.name + (p.id === myId ? ' (toi)' : '');
    li.append(dot, nm);
    if (p.id === hostId) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'hôte'; li.append(t); }
    ul.append(li);
  }
  show('start', hostId === myId); show('wait', hostId !== myId);
}
function fmtTime(t) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + s.toFixed(2).padStart(5, '0'); }
function renderBoard() {
  if (state !== 'finished') return;
  const ul = $('results'); ul.textContent = '';
  results.forEach((r, i) => {
    const li = document.createElement('li');
    const b = document.createElement('b'); b.textContent = (i + 1) + '.';
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = r.color;
    const nm = document.createElement('span'); nm.textContent = r.name;
    const t = document.createElement('span'); t.className = 'tag'; t.textContent = fmtTime(r.time);
    li.append(b, dot, nm, t); ul.append(li);
  });
  show('again', hostId === myId);
  show('board', true);
}

$('play').onclick = () => {
  initAudio();
  const name = $('name').value.trim() || 'Pilote';
  try { localStorage.setItem('kf_name', name); } catch {}
  connect(name, $('room').value.trim());
};
$('name').onkeydown = $('room').onkeydown = e => { if (e.key === 'Enter') $('play').click(); };
$('start').onclick = () => sendMsg({ t: 'start' });
$('again').onclick = () => sendMsg({ t: 'lobby' });
$('copy').onclick = async () => {
  const link = location.origin + location.pathname + '?room=' + roomCode + (params.has('p2p') ? '&p2p=1' : '');
  try { await navigator.clipboard.writeText(link); $('copy').textContent = 'Lien copié !'; }
  catch { prompt('Lien d\'invitation :', link); }
  setTimeout(() => ($('copy').textContent = 'Copier le lien d\'invitation'), 1500);
};
try { $('name').value = localStorage.getItem('kf_name') || ''; } catch {}
const params = new URLSearchParams(location.search);
if (params.get('room')) $('room').value = params.get('room').toUpperCase();

addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (!e.repeat && ['ShiftLeft', 'ShiftRight', 'KeyE', 'Enter'].includes(e.code)) useItem();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

// ───────────────────────── Course ─────────────────────────
function startRace(slots) {
  clearRace();
  results = [];
  for (const b of boxes) { b.off = 0; b.mesh.visible = true; }
  const place = slot => {
    const row = Math.floor(slot / 2), side = slot % 2 ? 1 : -1;
    const i = N - 5 - row * 4;
    return { x: PX[i] + NX[i] * side * 3, z: PZ[i] + NZ[i] * side * 3, a: trackAngle(i), idx: i };
  };
  for (const p of players) {
    const s = place(slots[p.id] ?? 0);
    if (p.id === myId) {
      Object.assign(me, s, { speed: 0, lat: 0, lap: 0, item: null, boostT: 0, spinT: 0, driftDir: 0, charge: 0, lean: 0, boxWait: 0 });
      me.kart = makeKart(p.color, null);
      camA = me.a;
    } else {
      remotes.set(p.id, { kart: makeKart(p.color, p.name), x: s.x, z: s.z, a: s.a, tx: s.x, tz: s.z, ta: s.a, ts: 0, prog: s.idx, flags: 0 });
    }
  }
  state = 'countdown';
  startAt = performance.now() + 3600;
  lastCount = 4;
  show('lobby', false); show('board', false); show('hud', true);
  camera.position.set(me.x - Math.sin(me.a) * 9, 4.5, me.z - Math.cos(me.a) * 9);
}

function useItem() {
  if (state !== 'race' || !me.item || me.spinT > 0) return;
  const s = Math.sin(me.a), c = Math.cos(me.a);
  if (me.item === 'turbo') { me.boostT = Math.max(me.boostT, 1.7); beep(300, 0.4, 0.1, 'sawtooth'); }
  else if (me.item === 'oil') sendMsg({ t: 'drop', k: 'oil', x: me.x - s * 3.5, z: me.z - c * 3.5, a: me.a, idx: me.idx });
  else if (me.item === 'rocket') { sendMsg({ t: 'drop', k: 'rocket', x: me.x + s * 3.5, z: me.z + c * 3.5, a: me.a, idx: me.idx }); beep(180, 0.3, 0.12, 'sawtooth'); }
  me.item = null;
}

const oilGeo = new THREE.CircleGeometry(1.7, 14).rotateX(-Math.PI / 2);
const oilMat = new THREE.MeshBasicMaterial({ color: '#15101c' });
const rocketGeo = new THREE.ConeGeometry(0.5, 2.2, 8).rotateX(Math.PI / 2);
const rocketMat = new THREE.MeshLambertMaterial({ color: '#ff3b3b', emissive: '#661111' });
function addHazard(m) {
  const mesh = m.k === 'oil' ? new THREE.Mesh(oilGeo, oilMat) : new THREE.Mesh(rocketGeo, rocketMat);
  mesh.position.set(m.x, m.k === 'oil' ? 0.16 : 0.9, m.z);
  mesh.rotation.y = m.a;
  scene.add(mesh);
  hazards.set(m.id, { k: m.k, owner: m.owner, x: m.x, z: m.z, a: m.a, idx: locate(m.x, m.z, ((m.idx % N) + N) % N, 20), age: 0, mesh });
}
function removeHazard(id) {
  const h = hazards.get(id); if (!h) return;
  scene.remove(h.mesh); hazards.delete(id);
}

function updateHazards(dt) {
  for (const [id, h] of hazards) {
    h.age += dt;
    if (h.k === 'rocket') {
      const fwd = Math.sin(h.a) * TX[h.idx] + Math.cos(h.a) * TZ[h.idx] >= 0 ? 1 : -1;
      const t = (h.idx + fwd * 7 + N) % N;
      const want = Math.atan2(PX[t] - h.x, PZ[t] - h.z);
      h.a += clamp(angDiff(want, h.a), -3.5 * dt, 3.5 * dt);
      h.x += Math.sin(h.a) * 72 * dt; h.z += Math.cos(h.a) * 72 * dt;
      h.idx = locate(h.x, h.z, h.idx);
      h.mesh.position.set(h.x, 0.9, h.z); h.mesh.rotation.y = h.a;
      if (h.age > 5 || Math.abs(lateral(h.x, h.z, h.idx)) > WALL) { removeHazard(id); continue; }
    }
    if (state !== 'race' || me.spinT > 0) continue;
    if (h.owner === myId && (h.k === 'rocket' || h.age < 1.5)) continue;
    const dx = h.x - me.x, dz = h.z - me.z;
    if (dx * dx + dz * dz < 2.3 * 2.3) {
      me.spinT = 1.3; me.driftDir = 0; me.charge = 0; me.boostT = 0;
      beep(120, 0.5, 0.15, 'sawtooth');
      sendMsg({ t: 'hit', id });
      removeHazard(id);
    }
  }
}

function updateMe(dt) {
  const racing = state === 'race';
  const up = keys.ArrowUp || keys.KeyW, down = keys.ArrowDown || keys.KeyS;
  let steer = (keys.ArrowLeft || keys.KeyA ? 1 : 0) - (keys.ArrowRight || keys.KeyD ? 1 : 0);
  const driftKey = !!keys.Space;
  const offroad = Math.abs(me.lat) > ROAD + 0.3;
  me.boostT = Math.max(0, me.boostT - dt);

  if (me.spinT > 0) {
    me.spinT -= dt;
    me.speed *= Math.exp(-3 * dt);
  } else if (racing) {
    const boosting = me.boostT > 0;
    const max = boosting ? (offroad ? 32 : BOOST_SPEED) : offroad ? GRASS_SPEED : MAX_SPEED;
    if (me.speed > max) me.speed = Math.max(max, me.speed - 30 * dt);
    else if (up || boosting) me.speed = Math.min(max, me.speed + (boosting ? 60 : 19) * dt);
    else if (down) me.speed = me.speed > 0 ? me.speed - 45 * dt : Math.max(-10, me.speed - 15 * dt);
    else me.speed *= Math.exp(-0.7 * dt);

    // dérapage
    if (driftKey && !driftPrev && steer && me.speed > 16 && !offroad) { me.driftDir = steer; me.charge = 0; }
    if (me.driftDir && (!driftKey || me.speed < 10)) {
      if (me.charge > 1.6) me.boostT = Math.max(me.boostT, 1.3);
      else if (me.charge > 0.7) me.boostT = Math.max(me.boostT, 0.6);
      if (me.charge > 0.7) beep(500, 0.2, 0.08, 'sawtooth');
      me.driftDir = 0; me.charge = 0;
    }
    let turn;
    if (me.driftDir) {
      turn = me.driftDir * (1.9 + steer * me.driftDir * 1.1);
      me.charge += dt * (1 + 0.5 * steer * me.driftDir);
    } else {
      turn = 2.1 * steer * clamp(Math.abs(me.speed) / 10, 0, 1) * Math.sign(me.speed || 1) * (1 - 0.25 * clamp(me.speed / MAX_SPEED, 0, 1));
    }
    me.a += turn * dt;
  } else if (state === 'finished') {
    // pilote automatique après l'arrivée
    const t = (me.idx + 8) % N;
    me.a += clamp(angDiff(Math.atan2(PX[t] - me.x, PZ[t] - me.z), me.a), -2.2 * dt, 2.2 * dt);
    me.speed += (18 - me.speed) * Math.min(1, 2 * dt);
    steer = 0;
  }
  driftPrev = driftKey;

  me.x += Math.sin(me.a) * me.speed * dt;
  me.z += Math.cos(me.a) * me.speed * dt;

  // collisions entre karts
  for (const r of remotes.values()) {
    const dx = me.x - r.x, dz = me.z - r.z, d = Math.hypot(dx, dz);
    if (d < 2.5 && d > 0.001) { const p = (2.5 - d) * 0.5; me.x += dx / d * p; me.z += dz / d * p; me.speed *= 1 - 0.6 * dt; }
  }

  // position sur le circuit, murs, tours
  const prev = me.idx;
  me.idx = locate(me.x, me.z, me.idx);
  me.lat = lateral(me.x, me.z, me.idx);
  if (Math.abs(me.lat) > WALL - 1.2) {
    const lim = (WALL - 1.2) * Math.sign(me.lat), over = me.lat - lim;
    me.x -= NX[me.idx] * over; me.z -= NZ[me.idx] * over; me.lat = lim;
    me.speed -= me.speed * 2.2 * dt;
  }
  if (prev > N * 0.75 && me.idx < N * 0.25) {
    me.lap++;
    if (racing && me.lap > LAPS) finish();
    else if (racing && me.lap > 1) beep(660, 0.25);
  } else if (prev < N * 0.25 && me.idx > N * 0.75) me.lap--;

  if (racing) {
    for (const p of PADS) if (me.idx >= p && me.idx <= p + 5 && Math.abs(me.lat) < 2.8) { if (me.boostT < 0.5) beep(300, 0.3, 0.08, 'sawtooth'); me.boostT = Math.max(me.boostT, 1.0); }
    const now = performance.now();
    if (!me.item && now > me.boxWait) for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]; if (!b.mesh.visible) continue;
      const dx = b.x - me.x, dz = b.z - me.z;
      if (dx * dx + dz * dz < 2.4 * 2.4) { me.boxWait = now + 600; sendMsg({ t: 'box', i, rank: myRank() }); break; }
    }
  }

  // visuel
  const k = me.kart;
  k.root.position.set(me.x, 0, me.z);
  k.root.rotation.y = me.a;
  me.lean += ((me.driftDir ? me.driftDir * 0.45 : steer * 0.08) - me.lean) * Math.min(1, 10 * dt);
  k.inner.rotation.y = me.spinT > 0 ? me.spinT * 14 : me.lean;
  k.flame.visible = me.boostT > 0;
  k.flame.scale.z = 0.7 + Math.random() * 0.6;
  const sp = !!me.driftDir;
  k.sparks[0].visible = k.sparks[1].visible = sp;
  if (sp) k.sparkM.color.set(me.charge > 1.6 ? '#ff7a1a' : me.charge > 0.7 ? '#ffe14d' : '#59c7ff');
}

function finish() {
  state = 'finished';
  const time = (performance.now() - startAt) / 1000;
  sendMsg({ t: 'finish', time });
  me.driftDir = 0; me.item = null;
  [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.25), i * 140));
  renderBoard();
}

function updateRemotes(dt) {
  for (const r of remotes.values()) {
    r.tx += Math.sin(r.ta) * r.ts * dt; r.tz += Math.cos(r.ta) * r.ts * dt;
    const f = Math.min(1, 12 * dt);
    r.x += (r.tx - r.x) * f; r.z += (r.tz - r.z) * f;
    r.a += angDiff(r.ta, r.a) * f;
    const k = r.kart;
    k.root.position.set(r.x, 0, r.z); k.root.rotation.y = r.a;
    k.inner.rotation.y = r.flags & 2 ? performance.now() * 0.014 : 0;
    k.flame.visible = !!(r.flags & 4);
    k.sparks[0].visible = k.sparks[1].visible = !!(r.flags & 1);
  }
}

const myProg = () => me.lap * N + me.idx;
function myRank() {
  if (state === 'finished') { const i = results.findIndex(r => r.id === myId); if (i >= 0) return i + 1; }
  let rank = 1; const p = myProg();
  for (const [id, r] of remotes) if (results.some(x => x.id === id) || r.prog > p) rank++;
  return rank;
}

// ───────────────────────── HUD ─────────────────────────
const mapCv = $('map'), mapG = mapCv.getContext('2d');
const mapBg = document.createElement('canvas'); mapBg.width = mapBg.height = 170;
const mapPt = (x, z) => [85 + x * 0.44, 85 + z * 0.44 - 8];
{
  const g = mapBg.getContext('2d');
  g.lineJoin = 'round';
  for (const [w, c] of [[9, 'rgba(255,255,255,.9)'], [5, '#3b3e48']]) {
    g.beginPath();
    for (let i = 0; i <= N; i += 4) { const [x, y] = mapPt(PX[i % N], PZ[i % N]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.closePath(); g.lineWidth = w; g.strokeStyle = c; g.stroke();
  }
}
let lastCount = 4, lastHud = '';
function updateHud(now) {
  mapG.clearRect(0, 0, 170, 170);
  mapG.drawImage(mapBg, 0, 0);
  const dot = (x, z, color, r) => { const [px, py] = mapPt(x, z); mapG.beginPath(); mapG.arc(px, py, r, 0, 7); mapG.fillStyle = color; mapG.fill(); mapG.lineWidth = 1.5; mapG.strokeStyle = '#000'; mapG.stroke(); };
  for (const [id, r] of remotes) dot(r.x, r.z, players.find(p => p.id === id)?.color || '#fff', 4);
  dot(me.x, me.z, players.find(p => p.id === myId)?.color || '#fff', 5.5);

  const rank = myRank(), t = Math.max(0, (now - startAt) / 1000);
  const hud = [rank, me.lap, me.item, Math.round(Math.abs(me.speed) * 4), state === 'race' ? t.toFixed(1) : state].join('|');
  if (hud !== lastHud) {
    lastHud = hud;
    $('rank').innerHTML = rank + '<small>' + (rank === 1 ? 'er' : 'e') + ' / ' + (remotes.size + 1) + '</small>';
    $('lapn').textContent = 'Tour ' + clamp(me.lap, 1, LAPS) + ' / ' + LAPS;
    if (state === 'race') $('time').textContent = fmtTime(t);
    $('item').textContent = me.item ? ITEM_ICON[me.item] : '';
    $('speed').innerHTML = Math.round(Math.abs(me.speed) * 4) + ' <small>km/h</small>';
  }
  let big = '';
  if (state === 'countdown') {
    const left = Math.ceil((startAt - now) / 1000);
    if (left <= 3) big = String(left);
    if (left !== lastCount && left <= 3 && left >= 1) { lastCount = left; beep(440, 0.2); }
  } else if (state === 'race' && now - startAt < 900) big = 'PARTEZ !';
  else if (state === 'finished') big = 'ARRIVÉE !';
  if ($('big').textContent !== big) $('big').textContent = big;
}

// ───────────────────────── Boucle ─────────────────────────
let last = performance.now(), camA = 0, netAcc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;

  boxMat.emissive.setHSL((now * 0.0003) % 1, 1, 0.5);
  for (const b of boxes) {
    if (!b.mesh.visible && now > b.off) b.mesh.visible = true;
    b.mesh.rotation.y += dt * 1.6; b.mesh.rotation.x += dt * 0.9;
    b.mesh.position.y = 1.4 + Math.sin(now * 0.003 + b.x) * 0.2;
  }

  if (me.kart) {
    if (state === 'countdown' && now >= startAt) { state = 'race'; beep(880, 0.5); }
    updateMe(dt);
    updateRemotes(dt);
    updateHazards(dt);
    updateHud(now);

    netAcc += dt;
    if (netAcc > 0.05) {
      netAcc = 0;
      const flags = (me.driftDir ? 1 : 0) | (me.spinT > 0 ? 2 : 0) | (me.boostT > 0 ? 4 : 0);
      sendMsg({ t: 's', d: [+me.x.toFixed(2), +me.z.toFixed(2), +me.a.toFixed(3), +me.speed.toFixed(1), myProg(), flags] });
    }

    // caméra de poursuite
    camA += angDiff(me.a, camA) * Math.min(1, 5 * dt);
    const s = Math.sin(camA), c = Math.cos(camA);
    const tx = me.x - s * 9, tz = me.z - c * 9, f = Math.min(1, 10 * dt);
    camera.position.x += (tx - camera.position.x) * f;
    camera.position.z += (tz - camera.position.z) * f;
    camera.position.y = 4.6;
    camera.lookAt(me.x + s * 5, 1.6, me.z + c * 5);
    const fov = me.boostT > 0 ? 84 : 70;
    if (Math.abs(camera.fov - fov) > 0.1) { camera.fov += (fov - camera.fov) * Math.min(1, 5 * dt); camera.updateProjectionMatrix(); }

    if (engGain) {
      engGain.gain.value = 0.035;
      engOsc.frequency.value = 55 + Math.abs(me.speed) * 4.5 + (me.driftDir ? 25 : 0);
    }
  } else {
    // survol du circuit dans les menus
    const t = now * 0.00008;
    camera.position.set(Math.sin(t) * 260, 130, Math.cos(t) * 260 + 10);
    camera.lookAt(0, 0, 10);
  }
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// mode test : ?auto=Nom rejoint (et ?go=1 lance) automatiquement
if (params.get('auto')) {
  connect(params.get('auto'), params.get('room') || 'TEST');
  if (params.get('go')) setTimeout(() => sendMsg({ t: 'start' }), 1500);
  if (params.get('drive')) setTimeout(() => { keys.ArrowUp = true; }, 5500);
}
window.__kf = { me, keys, PX, PZ, N, remotes, hazards, get state() { return state; }, get results() { return results; } };
