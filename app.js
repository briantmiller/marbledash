/* Marble Dash: rendering, input, sound and menus. Physics and levels live in core.js. */
(function () {
  'use strict';
  const C = window.MarbleCore, T = window.THREE;
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  /* ---------- save ---------- */
  const KEY = 'marble-dash-v1';
  let save = { stars: {}, unlocked: 1, bank: 0, diff: 0, mute: false, gems: {}, up: {}, owned: ['classic'], marble: 'classic', trails: ['none'], trail: 'none' };
  try { const sv = JSON.parse(localStorage.getItem(KEY)); if (sv) save = Object.assign(save, sv); } catch (e) {}
  save.up = Object.assign({ magnet: 0, power: 0, shield: 0, jump: 0, double: 0 }, save.up || {});
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch (e) {} };

  const UPGRADES = [
    { id: 'magnet', icon: '\u{1F9F2}', name: 'Super Magnet', desc: ['Magnet pulls coins from further away'], prices: [80, 220, 480] },
    { id: 'power', icon: '⏱️', name: 'Longer Powers', desc: ['Magnet and giant marble last longer'], prices: [100, 260, 520] },
    { id: 'shield', icon: '\u{1F6E1}️', name: 'Start Shield', desc: ['Start every level with a shield', 'Get a new shield after every fall'], prices: [150, 420] },
    { id: 'jump', icon: '\u{1F998}', name: 'Higher Jump', desc: ['Jump higher'], prices: [120, 360] },
    { id: 'double', icon: '\u{1F4B0}', name: 'Double Coins', desc: ['Every coin is worth 2'], prices: [650] }
  ];
  const RAINBOW = ['#ff4d4d', '#ffa23f', '#ffe14d', '#3ddc6a', '#3aa0ff', '#a45dff'];
  const MARBLES = [
    { id: 'classic', name: 'Classic', price: 0, power: 'A great all-round marble', bands: ['#ff4d4d', '#ffffff'] },
    { id: 'steel', name: 'Steel', price: 150, power: 'Heavy: turns push it half as much', bands: ['#8d96a8', '#e3e7ef'], metal: true },
    { id: 'bouncy', name: 'Bouncy', price: 250, power: 'Jumps higher', bands: ['#ff6fb5', '#ffe14d'], dots: true },
    { id: 'gold', name: 'Gold', price: 400, power: 'Pulls in nearby coins', bands: ['#ffbf00', '#fff0a0'], metal: true },
    { id: 'lucky', name: 'Lucky', price: 600, power: 'Finds extra power-ups', bands: ['#2fbf5b', '#d6ffd9'], dots: true },
    { id: 'rocket', name: 'Rocket', gems: 8, power: 'Zooms on every big downhill', bands: ['#ff5a1f', '#ffd23f', '#ff2d2d'] },
    { id: 'ghost', name: 'Ghost', gems: 15, power: 'Floats through the first thing it hits', bands: ['#f1eeff', '#c4b8ff'], ghost: true },
    { id: 'rainbow', name: 'Rainbow', gems: 24, power: 'Every coin is worth 3', bands: RAINBOW }
  ];
  const TRAILS = [
    { id: 'none', icon: '\u{1F6AB}', name: 'No trail', price: 0 },
    { id: 'rainbow', icon: '\u{1F308}', name: 'Rainbow trail', price: 120 },
    { id: 'sparkle', icon: '✨', name: 'Sparkle trail', price: 200 },
    { id: 'bubbles', icon: '\u{1FAE7}', name: 'Bubble trail', price: 300 }
  ];
  const CAVE_GEMS = 5, NORMAL = C.LEVELS.filter(l => !l.bonus).length, CAVE = C.LEVELS.findIndex(l => l.bonus);
  const gemCount = () => Object.values(save.gems).reduce((a, m) => a + ((m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1)), 0);
  const marbleOf = () => MARBLES.find(m => m.id === save.marble) || MARBLES[0];
  const ownedMarble = m => m.gems ? gemCount() >= m.gems : save.owned.includes(m.id);
  function mods() {
    const u = save.up, mk = save.marble;
    let jump = 12.5 + u.jump; if (mk === 'bouncy') jump *= 1.15;
    return { jump: Math.min(15, jump), magnetR: 6.5 + 2 * u.magnet, magnetT: 10 * (1 + 0.25 * u.power), giantT: 7 * (1 + 0.25 * u.power), startShield: u.shield,
      coinMul: (u.double ? 2 : 1) * (mk === 'rainbow' ? 3 : 1), driftMul: mk === 'steel' ? 0.5 : 1, goldR: mk === 'gold' ? 3.2 : 0, lucky: mk === 'lucky', rocket: mk === 'rocket', ghost: mk === 'ghost' };
  }
  const marbleCss = m => 'radial-gradient(circle at 32% 28%,rgba(255,255,255,.75),rgba(255,255,255,0) 38%),' +
    (m.bands.length > 2 ? 'linear-gradient(90deg,' + m.bands.join(',') + ')' : 'repeating-linear-gradient(90deg,' + m.bands[0] + ' 0 9px,' + m.bands[1] + ' 9px 18px)');

  /* ---------- sound ---------- */
  let ac = null;
  function audioOn() { if (ac || save.mute) return; try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; } }
  function tone(f, d, type, vol, f2, delay) {
    if (!ac || save.mute) return;
    try {
      const t0 = ac.currentTime + (delay || 0), o = ac.createOscillator(), g = ac.createGain();
      o.type = type || 'sine'; o.frequency.setValueAtTime(f, t0); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + d);
      g.gain.setValueAtTime(vol || 0.15, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + d);
      o.connect(g); g.connect(ac.destination); o.start(t0); o.stop(t0 + d + 0.02);
    } catch (e) {}
  }
  let coinStreak = 0, coinT = 0, bonkT = 0;
  const sfx = {
    coin() { const now = performance.now(); coinStreak = now - coinT < 500 ? Math.min(coinStreak + 1, 8) : 0; coinT = now; tone(880 * Math.pow(1.06, coinStreak), 0.12, 'triangle', 0.14, 1320 * Math.pow(1.06, coinStreak)); },
    jump() { tone(300, 0.16, 'sine', 0.16, 620); },
    land() { tone(140, 0.08, 'sine', 0.12, 70); },
    bonk() { const n = performance.now(); if (n - bonkT < 250) return; bonkT = n; tone(130, 0.12, 'square', 0.08, 70); },
    bump() { tone(520, 0.14, 'square', 0.08, 900); },
    hit() { tone(320, 0.4, 'sawtooth', 0.12, 50); },
    fall() { tone(500, 0.6, 'sine', 0.14, 60); },
    pad() { tone(350, 0.35, 'triangle', 0.18, 1400); },
    boost() { tone(200, 0.4, 'sawtooth', 0.08, 900); },
    power() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.14, 'triangle', 0.14, 0, i * 0.07)); },
    check() { tone(660, 0.12, 'triangle', 0.14); tone(990, 0.2, 'triangle', 0.14, 0, 0.1); },
    smash() { tone(180, 0.2, 'square', 0.1, 50); },
    scrape() { tone(90, 0.18, 'sawtooth', 0.05, 60); },
    funnel() { tone(220, 2.5, 'triangle', 0.07, 880); tone(330, 2.5, 'sine', 0.04, 1320); },
    gem() { [1047, 1319, 1568, 2093, 2637].forEach((f, i) => tone(f, 0.25, 'triangle', 0.13, 0, i * 0.06)); tone(523, 0.6, 'sine', 0.08, 1047); },
    streak(m) { [660, 880, 1100].slice(0, m).forEach((f, i) => tone(f * (m === 3 ? 1.25 : 1), 0.16, 'square', 0.07, 0, i * 0.07)); },
    buy() { tone(1319, 0.08, 'square', 0.08); tone(1760, 0.25, 'triangle', 0.12, 0, 0.07); },
    chest() { tone(180, 0.15, 'square', 0.08, 360); [784, 988, 1175, 1568, 1976].forEach((f, i) => tone(f, 0.18, 'triangle', 0.13, 0, 0.15 + i * 0.07)); },
    ghost() { tone(700, 0.5, 'sine', 0.1, 220); },
    rocket() { tone(150, 0.35, 'sawtooth', 0.05, 500); },
    finish() { [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.16, 0, i * 0.13)); }
  };

  /* ---------- renderer ---------- */
  const canvas = $('gl');
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 230);
  scene.add(new T.HemisphereLight(0xffffff, 0x7a86a8, 2.4));
  const sun = new T.DirectionalLight(0xffffff, 1.8); sun.position.set(4, 10, 6); scene.add(sun);
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.fov = w < h ? 78 : 60; camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();

  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
  }
  const lam = (color, o) => new T.MeshLambertMaterial(Object.assign({ color }, o || {}));
  const ribbonMat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  const checkerTex = canvasTex(256, 64, (g, w, h) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : '#1d2340'; g.fillRect(i * 16, j * 16, 16, 16); } });
  const boostTex = canvasTex(128, 128, (g) => {
    g.fillStyle = '#17c964'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#eaff5c'; g.lineWidth = 16; g.lineJoin = 'round';
    for (let k = 0; k < 2; k++) { const y = 54 + k * 60; g.beginPath(); g.moveTo(22, y); g.lineTo(64, y - 38); g.lineTo(106, y); g.stroke(); }
  });
  boostTex.wrapS = T.RepeatWrapping;
  const emojiTex = {};
  function emoji(ch) {
    return emojiTex[ch] || (emojiTex[ch] = canvasTex(128, 128, (g) => { g.font = '92px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 64, 70); }));
  }
  const GEMCOL = [0x35d4ff, 0xff4fd8, 0x4dff8a], GEMCSS = ['#35d4ff', '#ff4fd8', '#4dff8a'];
  const gemGeo = new T.OctahedronGeometry(0.6);
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); })();
  const POWER = { magnet: { ch: '\u{1F9F2}', col: 0xff5d5d }, shield: { ch: '\u{1F6E1}️', col: 0x4db5ff }, giant: { ch: '\u{1F344}', col: 0x5fe07a } };

  /* ---------- level scene ---------- */
  let world = null, L = null, st = null, ball, ballTex, shadow, shieldMesh;
  const col = new T.Color();

  /* ---------- track-to-world mapping: the track bends, banks and climbs ---------- */
  const MAP = { s0: -60, ds: 0.5, n: 0 };
  function buildMap() {
    const ds = MAP.ds, s0 = MAP.s0, last = L.pieces[L.pieces.length - 1], s1 = last.s1 + 120, n = Math.ceil((s1 - s0) / ds) + 1;
    const th = new Float32Array(n), X = new Float32Array(n), Z = new Float32Array(n), kap = new Float32Array(n), bank = new Float32Array(n), slope = new Float32Array(n);
    const headAt = s => { if (s <= 0) return 0; const p = C.pieceAt(L, s), u = clamp((s - p.s0) / p.len, 0, 1); return p.th0 + p.turn * u; };
    const hAt = s => { const ss = clamp(s, 0, last.s1); return C.yAt(C.pieceAt(L, ss), ss); };
    for (let i = 0; i < n; i++) th[i] = headAt(s0 + i * ds);
    for (let i = 1; i < n; i++) { const m = (th[i - 1] + th[i]) / 2; X[i] = X[i - 1] - Math.sin(m) * ds; Z[i] = Z[i - 1] - Math.cos(m) * ds; }
    const i0 = Math.round(-s0 / ds), ox = X[i0], oz = Z[i0]; for (let i = 0; i < n; i++) { X[i] -= ox; Z[i] -= oz; }
    for (let i = 1; i < n - 1; i++) kap[i] = (th[i + 1] - th[i - 1]) / (2 * ds);
    const win = 8;
    for (let i = 0; i < n; i++) { let a = 0, c = 0; for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) { a += kap[j]; c++; } bank[i] = clamp(a / c * 2.6, -0.32, 0.32); }
    for (let i = 0; i < n; i++) { const s = s0 + i * ds; slope[i] = hAt(s + 0.5) - hAt(s - 0.5); }
    Object.assign(MAP, { n, th, X, Z, bank, slope });
  }
  const smp = { th: 0, x: 0, z: 0, b: 0, sl: 0 };
  function sample(s) {
    let f = (s - MAP.s0) / MAP.ds; if (f < 0) f = 0; if (f > MAP.n - 1.001) f = MAP.n - 1.001;
    const i = f | 0, u = f - i, j = i + 1;
    smp.th = MAP.th[i] + (MAP.th[j] - MAP.th[i]) * u; smp.x = MAP.X[i] + (MAP.X[j] - MAP.X[i]) * u; smp.z = MAP.Z[i] + (MAP.Z[j] - MAP.Z[i]) * u;
    smp.b = MAP.bank[i] + (MAP.bank[j] - MAP.bank[i]) * u; smp.sl = MAP.slope[i] + (MAP.slope[j] - MAP.slope[i]) * u; return smp;
  }
  // world position of a spot on the track: s along, x sideways, h height
  function W(s, x, h, out, flat) {
    const q = sample(s), cs = Math.cos(q.th), sn = Math.sin(q.th), bk = flat ? 0 : q.b, cb = Math.cos(bk), sb = Math.sin(bk);
    return (out || new T.Vector3()).set(q.x + cs * x * cb, h + x * sb, q.z - sn * x * cb);
  }
  const _f = new T.Vector3(), _r = new T.Vector3(), _u = new T.Vector3(), _m = new T.Matrix4(), _v = new T.Vector3(), _v2 = new T.Vector3();
  function frameQ(s, q, pitch, flat) {
    const p = sample(s), cs = Math.cos(p.th), sn = Math.sin(p.th), bk = flat ? 0 : p.b, cb = Math.cos(bk), sb = Math.sin(bk);
    _r.set(cs * cb, sb, -sn * cb); _f.set(-sn, pitch ? p.sl : 0, -cs).normalize();
    _u.crossVectors(_r, _f).normalize(); _r.crossVectors(_f, _u);
    _m.makeBasis(_r, _u, _v.copy(_f).negate()); return (q || new T.Quaternion()).setFromRotationMatrix(_m);
  }
  function put(obj, s, x, h, pitch, flat) { W(s, x, h, obj.position, flat); frameQ(s, obj.quaternion, pitch, flat); return obj; }

  function ribbon(p, xa, xb, yOff, thick, colTop, colTop2, colSide) {
    const n = Math.max(1, Math.ceil(p.len)), pos = [], cols = [];
    const P = (i, xo, yo) => { const s = p.s0 + p.len * i / n, v = W(s, C.cxBase(p, s) + xo, C.yAt(p, s) + yOff + yo, _v); return [v.x, v.y, v.z]; };
    const quad = (a, b, c, d, hex) => { col.setHex(hex); for (const v of [a, b, c, a, c, d]) { pos.push(v[0], v[1], v[2]); cols.push(col.r, col.g, col.b); } };
    for (let i = 0; i < n; i++) {
      const s = p.s0 + p.len * i / n, top = (Math.floor(s / 2) % 2) ? colTop : colTop2;
      const a = P(i, xa, 0), b = P(i, xb, 0), c = P(i + 1, xb, 0), d = P(i + 1, xa, 0);
      const a2 = P(i, xa, -thick), b2 = P(i, xb, -thick), c2 = P(i + 1, xb, -thick), d2 = P(i + 1, xa, -thick);
      quad(a, b, c, d, top); quad(a2, a, d, d2, colSide); quad(b, b2, c2, c, colSide); quad(d2, c2, b2, a2, colSide);
      if (i === 0) quad(a2, b2, b, a, colSide);
      if (i === n - 1) quad(d, c, c2, d2, colSide);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
    g.computeVertexNormals(); return g;
  }
  // merge many geometries (non-indexed, same attributes) into one, so a stretch of track is a single draw call
  function mergeGeos(list, withColor) {
    let n = 0; for (const g of list) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), cl = withColor ? new Float32Array(n * 3) : null; let o = 0;
    for (const g of list) { pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3); if (cl) cl.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; g.dispose(); }
    const m = new T.BufferGeometry(); m.setAttribute('position', new T.BufferAttribute(pos, 3)); m.setAttribute('normal', new T.BufferAttribute(nor, 3)); if (cl) m.setAttribute('color', new T.BufferAttribute(cl, 3));
    m.computeBoundingSphere(); return m;
  }
  // a ready-made shape (ring, hoop) baked into world space with a flat colour, for merging
  const _q = new T.Quaternion(), _sc1 = new T.Vector3(1, 1, 1), _mt = new T.Matrix4();
  function bake(geo, obj, hex) {
    obj.updateMatrix(); const g = geo.index ? geo.toNonIndexed() : geo.clone(); g.applyMatrix4(obj.matrix);
    col.setHex(hex); const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
    g.setAttribute('color', new T.BufferAttribute(c, 3)); return g;
  }
  // a strip lying on the track with a texture that can scroll (conveyor belts)
  function strip(p, w, tex) {
    const n = Math.max(1, Math.ceil(p.len)), pos = [], uv = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const s = p.s0 + p.len * i / n, cx = C.cxBase(p, s), h = C.yAt(p, s) + 0.04;
      for (const k of [0, 1]) { const v = W(s, cx + (k ? w / 2 : -w / 2), h, _v); pos.push(v.x, v.y, v.z); uv.push(k * Math.max(1, Math.round(w / 1.6)), s / 1.6); }
      if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 3, a, a + 3, a + 2); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    return new T.Mesh(g, new T.MeshBasicMaterial({ map: tex, side: T.DoubleSide }));
  }
  // clear plastic tube around the track, with coloured rings
  function tube(p, solid, clear) {
    const n = Math.max(1, Math.ceil(p.len)), m = 16, Rt = p.w / 2 + 0.35, hc = 0.9, pos = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const s = p.s0 + p.len * i / n, cx = C.cxBase(p, s), h = C.yAt(p, s);
      for (let j = 0; j <= m; j++) { const a = -2.3 + 4.6 * j / m, v = W(s, cx + Rt * Math.sin(a), h + hc + Rt * Math.cos(a), _v); pos.push(v.x, v.y, v.z); }
      if (i < n) for (let j = 0; j < m; j++) { const a = i * (m + 1) + j, b2 = a + m + 1; idx.push(a, b2, a + 1, a + 1, b2, b2 + 1); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    clear.push(g.toNonIndexed()); g.dispose();
    const rg = new T.TorusGeometry(Rt, p.spiral ? 0.07 : 0.1, 6, 28), o = new T.Object3D();
    for (let s = p.s0 + 1.5; s < p.s1; s += 3.5) { put(o, s, C.cxBase(p, s), C.yAt(p, s) + hc, true); solid.push(bake(rg, o, TOY[Math.floor(s / 3.5) % TOY.length])); }
    rg.dispose();
  }
  function cylBetween(a, b, r, mat) {
    const len = a.distanceTo(b), m = new T.Mesh(new T.CylinderGeometry(r, r, len, 8), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), _v2.copy(b).sub(a).normalize()); return m;
  }

  const tubeMat = new T.MeshLambertMaterial({ color: 0xbfe8ff, transparent: true, opacity: 0.22, side: T.DoubleSide, depthWrite: false });
  const TOY = [0xff4d4d, 0xffc61a, 0x3aa0ff, 0x3ddc6a, 0xa45dff, 0xff7ac2];
  const ringMats = TOY.map(c => lam(c));
  const conveyorTex = canvasTex(128, 128, (g) => {
    g.fillStyle = '#2b2f3a'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#ffd23f'; g.lineWidth = 18; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(18, 100); g.lineTo(64, 40); g.lineTo(110, 100); g.stroke();
  });
  conveyorTex.wrapS = conveyorTex.wrapT = T.RepeatWrapping;
  const candyTex = canvasTex(256, 64, (g, w, h) => { for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#ff4d8d'; g.fillRect(i * 16, 0, 16, h); } });
  candyTex.wrapS = T.RepeatWrapping; candyTex.repeat.set(2, 1);
  const letterMats = ['A', 'B', 'C', '1', '2', '3', '★', '♥'].map((ch, i) => new T.MeshLambertMaterial({ map: canvasTex(128, 128, (g) => {
    g.fillStyle = '#' + new T.Color(TOY[i % TOY.length]).getHexString(); g.fillRect(0, 0, 128, 128); g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 10; g.strokeRect(8, 8, 112, 112);
    g.fillStyle = '#fff'; g.font = 'bold 84px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ch, 64, 70);
  }) }));
  const SHARED = new Set([checkerTex, boostTex, conveyorTex, candyTex, glowTex]);
  letterMats.forEach(m => SHARED.add(m.map));
  const keepMats = new Set([ribbonMat, tubeMat].concat(ringMats, letterMats));

  function disposeWorld() {
    if (!world) return;
    world.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const mt of mats) { if (keepMats.has(mt)) continue; if (mt.map && !SHARED.has(mt.map) && !Object.values(emojiTex).includes(mt.map) && mt.map !== ballTex) mt.map.dispose(); mt.dispose(); }
    });
    scene.remove(world); world = null; spinners.length = 0; scrollers.length = 0;
  }

  function makeBallTex() {
    const mk = marbleOf();
    return canvasTex(256, 128, (g, w, h) => {
      const n = mk.bands.length === 2 ? 8 : mk.bands.length * 2;
      for (let i = 0; i < n; i++) { g.fillStyle = mk.bands[i % mk.bands.length]; g.fillRect(i * w / n, 0, w / n + 1, h); }
      g.fillStyle = 'rgba(255,255,255,.9)';
      if (mk.dots) for (let i = 0; i < 14; i++) { g.beginPath(); g.arc((i * 47) % 256, 20 + (i * 37) % 90, 7, 0, 7); g.fill(); }
      else { g.beginPath(); g.arc(64, 64, 16, 0, 7); g.fill(); g.beginPath(); g.arc(192, 64, 16, 0, 7); g.fill(); }
    });
  }
  function ballMaterial() {
    const mk = marbleOf();
    if (mk.metal) return new T.MeshPhongMaterial({ map: ballTex, shininess: 90, specular: 0x999999 });
    return new T.MeshLambertMaterial({ map: ballTex, transparent: !!mk.ghost, opacity: mk.ghost ? 0.62 : 1 });
  }

  const spinners = [], scrollers = [];
  function buildScene() {
    disposeWorld(); world = new T.Group(); scene.add(world); buildMap();
    const th = L.theme; scene.background = new T.Color(th.sky); scene.fog = new T.Fog(th.sky, 70, 210);
    document.body.style.background = '#' + new T.Color(th.sky).getHexString();
    let seed = 7 + L.idx * 13; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const railCol = 0xffffff, all = L.pieces.concat(L.sides);

    // track, rails, tubes, conveyor belts. Static track is merged into one mesh per stretch so it draws quickly.
    const chunks = new Map(), chunk = k => chunks.get(k) || chunks.set(k, { solid: [], clear: [] }).get(k);
    for (const p of all) {
      if (p.kind !== 'p') continue;
      const lift = p.par ? 0.02 : 0, geos = [ribbon(p, -p.w / 2, p.w / 2, lift, 0.7, th.a, th.b, th.side)];
      if (p.railL) geos.push(ribbon(p, -p.w / 2, -p.w / 2 + 0.22, 0.42, 0.42, railCol, 0xff7a7a, 0xd9dde8));
      if (p.railR) geos.push(ribbon(p, p.w / 2 - 0.22, p.w / 2, 0.42, 0.42, railCol, 0xff7a7a, 0xd9dde8));
      if (p.move) {
        const grp = new T.Group(); grp.add(new T.Mesh(mergeGeos(geos, true), ribbonMat));
        const q = sample((p.s0 + p.s1) / 2); p.nvec = new T.Vector3(Math.cos(q.th), 0, -Math.sin(q.th)); p.mesh = grp; world.add(grp); continue;
      }
      const ck = chunk(Math.floor(p.s0 / 50)); ck.solid.push(...geos);
      if (p.tube) tube(p, ck.solid, ck.clear);
      if (p.lift) { const tx = conveyorTex.clone(); tx.needsUpdate = true; world.add(strip(p, p.w - 0.9, tx)); scrollers.push(tx); }
    }

    // where the track runs, for keeping stilts from poking through lower track
    let minY = 1e9, maxY = -1e9; const bands = [], CELL = 6, grid = new Map();
    const addBand = (x, z, h, hw) => { bands.push([x, z, h, hw]); const k = Math.floor(x / CELL) + ',' + Math.floor(z / CELL); (grid.get(k) || grid.set(k, []).get(k)).push(bands.length - 1); };
    for (const p of all) {
      if (p.kind === 'funnel') { const c = W(p.sc, p.cx, 0, _v, true); addBand(c.x, c.z, p.y0 - p.depth - 0.5, p.R0 + 0.5); minY = Math.min(minY, p.y1); continue; }
      if (p.kind !== 'p') continue;
      for (let s = p.s0; s <= p.s1; s += 1.5) { const h = C.yAt(p, s), v = W(s, C.cxBase(p, s), h, _v, true); addBand(v.x, v.z, h, p.w / 2 + (p.tube ? 0.6 : 0)); minY = Math.min(minY, h); maxY = Math.max(maxY, h); }
    }
    const blocked = (x, z, top, pad) => {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const l = grid.get((cx + i) + ',' + (cz + j)); if (!l) continue;
        for (const k of l) { const bd = bands[k]; if (bd[2] < top - 1.2 && Math.hypot(bd[0] - x, bd[1] - z) < bd[3] + pad) return true; } }
      return false;
    };
    const groundY = minY - 9;

    // playroom floor
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < MAP.n; i += 8) { x0 = Math.min(x0, MAP.X[i]); x1 = Math.max(x1, MAP.X[i]); z0 = Math.min(z0, MAP.Z[i]); z1 = Math.max(z1, MAP.Z[i]); }
    const fw = x1 - x0 + 260, fd = z1 - z0 + 260, fc = new T.Color(th.floor), fc2 = fc.clone().multiplyScalar(0.88);
    const floorTex = canvasTex(256, 256, (g) => { g.fillStyle = '#' + fc.getHexString(); g.fillRect(0, 0, 256, 256); g.fillStyle = '#' + fc2.getHexString(); g.fillRect(0, 0, 128, 128); g.fillRect(128, 128, 128, 128);
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 6; g.strokeRect(0, 0, 256, 256); });
    floorTex.wrapS = floorTex.wrapT = T.RepeatWrapping; floorTex.repeat.set(fw / 24, fd / 24);
    const floor = new T.Mesh(new T.PlaneGeometry(fw, fd), new T.MeshLambertMaterial({ map: floorTex }));
    floor.rotation.x = -Math.PI / 2; floor.position.set((x0 + x1) / 2, groundY, (z0 + z1) / 2); world.add(floor);

    // stilts holding the track up, in toy colours
    const posts = [];
    for (const p of all) {
      if (p.kind !== 'p' || p.move || p.spiral || (p.par && p.par.kind === 'gap' && !p.par.void)) continue;
      for (let s = p.s0 + 2; s < p.s1 - 0.5; s += 6) {
        const h = C.yAt(p, s) - 0.7, v = W(s, C.cxBase(p, s), h, _v, true);
        if (h - groundY < 1 || blocked(v.x, v.z, h, 0.6)) continue;
        posts.push([v.x, v.z, h, groundY, posts.length % TOY.length]);
      }
    }
    for (const p of L.pieces) if (p.kind === 'funnel') for (const a of [Math.PI / 3, Math.PI, Math.PI * 5 / 3]) {
      const s = p.sc + p.R0 * Math.cos(a), x = p.cx + p.R0 * Math.sin(a), v = W(s, x, 0, _v, true), top = p.y0 - 0.5;
      if (!blocked(v.x, v.z, top, 0.5)) posts.push([v.x, v.z, top, groundY, 1]);
    }
    // spiral towers: a centre mast with spokes out to each loop
    const mastMat = lam(0xffffff), spokeMat = lam(0xffc61a);
    for (const p of L.pieces) {
      if (!p.spiral || !p.spiral.first) continue;
      const sp = p.spiral, c = W(p.s0, -sp.dir * sp.rad, 0, new T.Vector3(), true);
      let top = -1e9; for (const q of L.pieces) if (q.spiral && q.s0 >= p.s0 && q.s0 < p.s0 + 200 && Math.abs(q.spiral.rad - sp.rad) < 0.01) {
        top = Math.max(top, q.y0); const sm = (q.s0 + q.s1) / 2, hm = C.yAt(q, sm) - 0.5;
        world.add(cylBetween(new T.Vector3(c.x, hm, c.z), W(sm, 0, hm, new T.Vector3(), true), 0.14, spokeMat));
      }
      const mast = new T.Mesh(new T.CylinderGeometry(0.55, 0.7, top + 4 - groundY, 16), new T.MeshLambertMaterial({ map: candyTex }));
      mast.position.set(c.x, (top + 4 + groundY) / 2, c.z); world.add(mast);
      const knob = new T.Mesh(new T.SphereGeometry(1.1, 18, 12), lam(0xff4d4d)); knob.position.set(c.x, top + 4.6, c.z); world.add(knob);
    }
    if (posts.length) {
      const pm = new T.InstancedMesh(new T.CylinderGeometry(0.3, 0.38, 1, 8), lam(0xffffff), posts.length), mtx = new T.Matrix4(), q = new T.Quaternion(), sc = new T.Vector3();
      posts.forEach((pp, i) => { mtx.compose(_v.set(pp[0], (pp[2] + pp[3]) / 2, pp[1]), q, sc.set(1, pp[2] - pp[3], 1)); pm.setMatrixAt(i, mtx); pm.setColorAt(i, col.setHex(TOY[pp[4]])); });
      world.add(pm);
    }

    // funnels
    for (const p of L.pieces) {
      if (p.kind !== 'funnel') continue;
      const g = new T.Group(), top = p.y0 - 0.15;
      const cone = new T.Mesh(new T.CylinderGeometry(p.R0 + 0.15, 0.85, p.depth, 44, 1, true), new T.MeshLambertMaterial({ map: candyTex, side: T.DoubleSide }));
      cone.position.y = -p.depth / 2; g.add(cone);
      const rim = new T.Mesh(new T.TorusGeometry(p.R0 + 0.2, 0.25, 8, 44), lam(0xffc61a)); rim.rotation.x = Math.PI / 2; g.add(rim);
      const pipeH = top - p.depth - p.y1, pipe = new T.Mesh(new T.CylinderGeometry(0.9, 0.9, pipeH, 18, 1, true), tubeMat); pipe.position.y = -p.depth - pipeH / 2; g.add(pipe);
      for (let k = 1; k < pipeH; k += 1.8) { const r = new T.Mesh(new T.TorusGeometry(0.92, 0.07, 6, 18), ringMats[k % ringMats.length]); r.rotation.x = Math.PI / 2; r.position.y = -p.depth - k; g.add(r); }
      put(g, p.sc, p.cx, top, false, true); world.add(g);
    }

    // hoops over the track and pinwheels beside it
    let nextHoop = 40, nextWheel = 60, wheelSide = 1;
    for (const p of L.pieces) {
      if (p.kind !== 'p' || p.tube || p.move || Math.abs(p.y1 - p.y0) / p.len > 0.25) continue;
      for (let s = p.s0 + 1; s < p.s1 - 1; s += 2) {
        if (s >= nextHoop && !p.sides.length) {
          nextHoop = s + 45 + rnd() * 30; const h = C.yAt(p, s);
          const hg = new T.TorusGeometry(p.w / 2 + 0.7, 0.2, 8, 32, Math.PI), o = new T.Object3D(); put(o, s, C.cxBase(p, s), h - 0.1, true);
          chunk(Math.floor(p.s0 / 50)).solid.push(bake(hg, o, TOY[Math.floor(rnd() * TOY.length)])); hg.dispose();
        }
        if (s >= nextWheel) {
          nextWheel = s + 55 + rnd() * 40; wheelSide = -wheelSide; const h = C.yAt(p, s), x = C.cxBase(p, s) + wheelSide * (p.w / 2 + 3.5), v = W(s, x, h + 3.2, new T.Vector3(), true);
          if (blocked(v.x, v.z, h + 3.2, 1.2)) continue;
          posts.length; const pole = new T.Mesh(new T.CylinderGeometry(0.16, 0.2, v.y - groundY, 8), lam(0xffffff)); pole.position.set(v.x, (v.y + groundY) / 2, v.z); world.add(pole);
          const wheel = new T.Group();
          for (let k = 0; k < 4; k++) {
            const bl = new T.Mesh(new T.ConeGeometry(0.75, 1.9, 3), lam(TOY[(k + Math.floor(rnd() * 6)) % TOY.length], { side: T.DoubleSide }));
            bl.position.set(Math.cos(k * Math.PI / 2) * 0.95, Math.sin(k * Math.PI / 2) * 0.95, 0); bl.rotation.z = k * Math.PI / 2 - Math.PI / 2; bl.scale.z = 0.25; wheel.add(bl);
          }
          wheel.add(new T.Mesh(new T.SphereGeometry(0.28, 10, 8), lam(0xffffff)));
          const holder = new T.Group(); holder.add(wheel); put(holder, s, x, h + 3.2, false, true); holder.rotateY(-wheelSide * 0.6); world.add(holder);
          spinners.push([wheel, 2 + rnd() * 2]);
        }
      }
    }
    for (const ck of chunks.values()) {
      if (ck.solid.length) world.add(new T.Mesh(mergeGeos(ck.solid, true), ribbonMat));
      if (ck.clear.length) world.add(new T.Mesh(mergeGeos(ck.clear, false), tubeMat));
    }
    // toy blocks scattered on the floor
    for (let i = 0, tries = 0; i < 46 && tries < 400; tries++) {
      const s = rnd() * L.finishS, side = rnd() < 0.5 ? -1 : 1, v = W(s, side * (9 + rnd() * 30), 0, new T.Vector3(), true), size = 2 + rnd() * 2.5;
      if (blocked(v.x, v.z, 1e9, size + 2)) continue;
      const bx = new T.Mesh(new T.BoxGeometry(size, size, size), letterMats[Math.floor(rnd() * letterMats.length)]); bx.position.set(v.x, groundY + size / 2, v.z); bx.rotation.y = rnd() * 6; world.add(bx); i++;
    }
    // a few clouds high above
    const cg = new T.IcosahedronGeometry(1, 1), cm = new T.MeshLambertMaterial({ color: L.idx >= 5 ? 0x8f9bff : 0xffffff, flatShading: true });
    for (let i = 0; i < L.finishS / 30; i++) {
      const m = new T.Mesh(cg, cm), sc = 3 + rnd() * 5, v = W(i * 30, (rnd() < 0.5 ? -1 : 1) * (20 + rnd() * 40), maxY + 14 + rnd() * 20, new T.Vector3(), true);
      m.position.copy(v); m.scale.set(sc * 1.6, sc * 0.7, sc); world.add(m);
    }

    // obstacles
    for (const o of L.obs) {
      let m;
      if (o.type === 'block' || o.type === 'slider') { m = new T.Group(); const bx = new T.Mesh(new T.BoxGeometry(o.hw * 2, o.h, o.hd * 2), lam(o.type === 'block' ? 0xf08a3c : 0x8e5cf5)); bx.position.y = o.h / 2; m.add(bx); }
      else if (o.type === 'bumper') {
        m = new T.Group(); const a = new T.Mesh(new T.CylinderGeometry(o.r, o.r, 0.9, 20), lam(0xff4f9a)); a.position.y = 0.45;
        const b = new T.Mesh(new T.CylinderGeometry(o.r * 0.6, o.r * 0.6, 0.12, 20), lam(0xffffff)); b.position.y = 0.95; m.add(a, b);
      } else if (o.type === 'spinner') {
        m = new T.Group(); const post = new T.Mesh(new T.CylinderGeometry(0.32, 0.4, 0.9, 12), lam(0xffffff)); post.position.y = 0.45;
        const bar = new T.Group();
        for (let k = 0; k < 4; k++) { const seg = new T.Mesh(new T.BoxGeometry(o.len / 2, 0.36, 0.44), lam(k % 2 ? 0xffffff : 0xff3b3b)); seg.position.set(-o.len + o.len / 4 + k * o.len / 2, 0.55, 0); bar.add(seg); }
        m.add(post, bar); o.bar = bar;
      } else if (o.type === 'spikes') {
        m = new T.Group(); const base = new T.Mesh(new T.BoxGeometry(o.hw * 2, 0.1, o.hd * 2), lam(0xd93636)); base.position.y = 0.05; m.add(base);
        const nx = Math.max(1, Math.round(o.hw * 2 / 0.55)), nz = Math.max(1, Math.round(o.hd * 2 / 0.55)), cgeo = new T.ConeGeometry(0.2, 0.5, 6), cmat = lam(0xf2f4f8);
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const c = new T.Mesh(cgeo, cmat); c.position.set(-o.hw + (i + 0.5) * o.hw * 2 / nx, 0.33, -o.hd + (j + 0.5) * o.hd * 2 / nz); m.add(c); }
      } else if (o.type === 'saw') {
        m = new T.Group(); const spin = new T.Group(); const disc = new T.Mesh(new T.CylinderGeometry(o.r * 0.8, o.r * 0.8, 0.2, 16), lam(0xe23b3b)); disc.rotation.x = Math.PI / 2; spin.add(disc);
        const hub = new T.Mesh(new T.CylinderGeometry(o.r * 0.3, o.r * 0.3, 0.26, 12), lam(0xffffff)); hub.rotation.x = Math.PI / 2; spin.add(hub);
        const tg = new T.ConeGeometry(0.16, 0.34, 4), tm = lam(0xf2f4f8);
        for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2, c = new T.Mesh(tg, tm); c.position.set(Math.cos(a) * o.r * 0.9, Math.sin(a) * o.r * 0.9, 0); c.rotation.z = a - Math.PI / 2; spin.add(c); }
        spin.position.y = o.r; m.add(spin); o.spin = spin;
      }
      put(m, o.s, o.x, o.y); o.mesh = m; world.add(m);
    }
    // items
    const coinGeo = new T.CylinderGeometry(0.38, 0.38, 0.1, 18), coinMat = lam(0xffc61a, { emissive: 0x7a4a00 });
    for (const it of L.items) {
      const g = new T.Group();
      if (it.type === 'coin') { const m = new T.Mesh(coinGeo, coinMat); m.rotation.x = Math.PI / 2; g.add(m); }
      else if (it.type === 'gem') {
        const had = (save.gems[L.idx] >> it.k) & 1, c = GEMCOL[it.k];
        const gm = new T.Mesh(gemGeo, new T.MeshPhongMaterial({ color: c, emissive: c, emissiveIntensity: 0.45, shininess: 120, specular: 0xffffff, flatShading: true, transparent: !!had, opacity: had ? 0.4 : 1 }));
        gm.scale.set(1, 1.35, 1); g.add(gm);
        const glow = new T.Sprite(new T.SpriteMaterial({ map: glowTex, color: c, transparent: true, opacity: had ? 0.25 : 0.7, depthWrite: false })); glow.scale.set(3.2, 3.2, 1); g.add(glow);
        it.spinner = gm;
      }
      else {
        const P = POWER[it.type];
        g.add(new T.Mesh(new T.SphereGeometry(0.62, 18, 12), new T.MeshLambertMaterial({ color: P.col, transparent: true, opacity: 0.55 })));
        const sp = new T.Sprite(new T.SpriteMaterial({ map: emoji(P.ch), depthTest: false })); sp.scale.set(0.95, 0.95, 1); g.add(sp);
      }
      W(it.s, it.x, it.y, g.position); it.mesh = g; it.y0 = it.y; world.add(g);
    }
    // pads
    for (const pd of L.pads) {
      const m = new T.Group();
      if (pd.type === 'boost') {
        const tx = boostTex.clone(); tx.needsUpdate = true; tx.repeat.set(Math.round(pd.w / 1.3), 1);
        const pl = new T.Mesh(new T.PlaneGeometry(pd.w - 0.5, 2.4), new T.MeshBasicMaterial({ map: tx })); pl.rotation.x = -Math.PI / 2; pl.position.y = 0.04; m.add(pl); scrollers.push(tx); tx.boost = true;
      } else {
        const a = new T.Mesh(new T.CylinderGeometry(Math.min(2.4, pd.w / 2 - 0.4), Math.min(2.4, pd.w / 2 - 0.4), 0.3, 24), lam(0x3aa0ff)); a.position.y = 0.15;
        const b2 = new T.Mesh(new T.CylinderGeometry(Math.min(2, pd.w / 2 - 0.8), Math.min(2, pd.w / 2 - 0.8), 0.34, 24), lam(0xffe14d, { emissive: 0x665500 })); b2.position.y = 0.17; m.add(a, b2);
      }
      put(m, pd.s, pd.x, pd.y, true); pd.mesh = m; world.add(m);
    }
    // checkpoints + finish
    const gate = (x, y, s, w, mat) => {
      const g = new T.Group(), pg = new T.CylinderGeometry(0.12, 0.12, 3, 8), pm = lam(0xffffff);
      for (const sd of [-1, 1]) { const p = new T.Mesh(pg, pm); p.position.set(sd * (w / 2 - 0.12), 1.5, 0); g.add(p); }
      const ban = new T.Mesh(new T.BoxGeometry(w, 0.6, 0.12), mat); ban.position.y = 3; g.add(ban); put(g, s, x, y); world.add(g); return ban;
    };
    for (const c of L.checks) c.ban = gate(c.x, c.y, c.s, c.w, lam(0xb8c0d4));
    gate(L.finishX, L.finishY, L.finishS, L.finishW, new T.MeshBasicMaterial({ map: checkerTex }));
    const fs = new T.Group(), strp = new T.Mesh(new T.PlaneGeometry(L.finishW, 2), new T.MeshBasicMaterial({ map: checkerTex })); strp.rotation.x = -Math.PI / 2; strp.position.y = 0.04; fs.add(strp); put(fs, L.finishS, L.finishX, L.finishY); world.add(fs);
    // ball
    if (ballTex) ballTex.dispose(); ballTex = makeBallTex();
    ball = new T.Mesh(new T.SphereGeometry(0.5, 28, 18), ballMaterial()); ball.userData.op = ball.material.opacity; world.add(ball);
    trail.length = 0; const tg = new T.SphereGeometry(0.22, 8, 6), og = new T.OctahedronGeometry(0.2);
    for (let i = 0; i < 80; i++) { const m = new T.Mesh(save.trail === 'sparkle' ? og : tg, new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false })); m.visible = false; world.add(m); trail.push({ m, life: 0, max: 1, v: new T.Vector3() }); }
    shieldMesh = new T.Mesh(new T.SphereGeometry(0.72, 18, 12), new T.MeshLambertMaterial({ color: 0x7fd0ff, transparent: true, opacity: 0.4 })); shieldMesh.visible = false; world.add(shieldMesh);
    shadow = new T.Mesh(new T.CircleGeometry(0.5, 20), new T.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false })); world.add(shadow);
    // particles
    parts.length = 0; const pgeo = new T.BoxGeometry(0.2, 0.2, 0.2);
    for (let i = 0; i < 70; i++) { const m = new T.Mesh(pgeo, new T.MeshBasicMaterial({ color: 0xffffff })); m.visible = false; world.add(m); parts.push({ m, life: 0, v: new T.Vector3() }); }
  }
  const parts = [], trail = []; let partI = 0, trailI = 0, trailT = 0;
  function burst(s, x, y, n, colors, speed) {
    const at = W(s, x, y, _v2);
    for (let i = 0; i < n; i++) {
      const p = parts[partI = (partI + 1) % parts.length]; p.life = 0.6 + Math.random() * 0.5; p.m.visible = true; p.m.position.copy(at);
      p.m.material.color.setHex(colors[i % colors.length]); p.v.set((Math.random() - 0.5) * speed, Math.random() * speed, (Math.random() - 0.5) * speed);
    }
  }

  /* ---------- input ---------- */
  const inp = { steer: 0, jump: false }; let touchSteer = 0, steerId = null, anchorX = 0, keyL = false, keyR = false, keySteer = 0;
  const knob = $('knob'), steerEl = $('steer'), jumpBtn = $('jump');
  canvas.addEventListener('pointerdown', e => { audioOn(); if (steerId !== null) return; steerId = e.pointerId; anchorX = e.clientX; touchSteer = 0; try { canvas.setPointerCapture(e.pointerId); } catch (er) {} });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== steerId) return;
    const range = clamp(window.innerWidth * 0.11, 60, 130); let v = clamp((e.clientX - anchorX) / range, -1, 1);
    // let the anchor follow when the finger overshoots, so reversing direction responds at once
    if (e.clientX - anchorX > range) anchorX = e.clientX - range; if (anchorX - e.clientX > range) anchorX = e.clientX + range;
    touchSteer = Math.abs(v) < 0.05 ? 0 : v;
  });
  const endSteer = e => { if (e.pointerId === steerId) { steerId = null; touchSteer = 0; } };
  canvas.addEventListener('pointerup', endSteer); canvas.addEventListener('pointercancel', endSteer);
  jumpBtn.addEventListener('pointerdown', e => { e.preventDefault(); audioOn(); inp.jump = true; jumpBtn.classList.add('down'); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => jumpBtn.addEventListener(ev, () => jumpBtn.classList.remove('down')));
  window.addEventListener('keydown', e => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keyL = true;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keyR = true;
    if ((e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') && !e.repeat) { inp.jump = true; audioOn(); }
    if (e.code === 'Escape' && mode === 'play') pause();
    if (['Space', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', e => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keyL = false; if (e.code === 'ArrowRight' || e.code === 'KeyD') keyR = false; });
  document.addEventListener('contextmenu', e => e.preventDefault());

  /* ---------- game flow ---------- */
  let lookY = 0, mode = 'home', levelIdx = 0, last = 0, acc = 0, camX = 0, camY = 0, hintT = 0, winT = 0, shake = 0;
  const multEl = $('mult'), gemHud = $('gemHud'); let multShown = false, gemsAtStart = 0;
  const hudCoins = $('coinN'), barI = $('bar').firstElementChild, hintEl = $('hint'), powersEl = $('powers');
  const show = (id, on) => $(id).classList.toggle('hidden', !on);

  function renderGemHud() {
    if (!L || L.bonus) { gemHud.classList.add('hidden'); return; }
    gemHud.classList.remove('hidden'); const m = save.gems[L.idx] || 0, run = st ? st.gems : [];
    gemHud.innerHTML = [0, 1, 2].map(k => '<i class="gm' + (run.includes(k) ? ' new' : (m >> k) & 1 ? ' had' : '') + '" style="--c:' + GEMCSS[k] + '"></i>').join('');
  }
  function startLevel(i) {
    levelIdx = i; const md = mods(); L = C.build(i, save.diff, md); st = C.newState(L, md); buildScene(); gemsAtStart = gemCount(); renderGemHud();
    multShown = false; multEl.classList.add('off');
    $('lvlName').textContent = L.bonus ? '\u2B50 ' + L.name : (i + 1) + '. ' + L.name; hudCoins.textContent = '0'; barI.style.width = '0%'; hintEl.classList.add('off'); powersEl.innerHTML = '';
    camX = st.x; camY = st.y; lookY = 0; camSnap = true; acc = 0; touchSteer = 0; steerId = null; inp.jump = false;
    show('home', false); show('win', false); show('paused', false); show('hud', true); mode = 'play'; last = performance.now();
  }
  function pause() { if (mode !== 'play') return; mode = 'paused'; show('paused', true); }
  function resume() { show('paused', false); mode = 'play'; last = performance.now(); }
  function goHome() { mode = 'home'; show('hud', false); show('win', false); show('paused', false); show('shop', false); renderHome(); show('home', true); }

  let chestBonus = 0;
  function finish() {
    const frac = st.coins / Math.max(1, L.coinTotal), stars = frac >= 0.85 ? 3 : frac >= 0.5 ? 2 : 1, key = save.diff + '_' + levelIdx, first = !save.stars[key];
    save.stars[key] = Math.max(save.stars[key] || 0, stars);
    if (!L.bonus) save.unlocked = Math.max(save.unlocked, Math.min(NORMAL, levelIdx + 2));
    chestBonus = (20 + 20 * stars + (first ? 50 : 0)) * (save.up.double ? 2 : 1);
    save.bank += st.earn + chestBonus; persist();
    $('stars').innerHTML = [0, 1, 2].map(i => i < stars ? '<b>★</b>' : '★').join('');
    $('winCoins').textContent = '+' + st.earn;
    const wg = $('winGems');
    if (L.bonus) wg.innerHTML = ''; else { const m = save.gems[levelIdx] || 0; wg.innerHTML = [0, 1, 2].map(k => '<i class="gm' + (st.gems.includes(k) ? ' new' : (m >> k) & 1 ? ' had' : '') + '" style="--c:' + GEMCSS[k] + '"></i>').join(''); }
    // things that just unlocked
    const now = gemCount(), notes = [];
    if (gemsAtStart < CAVE_GEMS && now >= CAVE_GEMS) notes.push('⭐ Coin Cave bonus level unlocked!');
    for (const mk of MARBLES) if (mk.gems && gemsAtStart < mk.gems && now >= mk.gems) notes.push('\u{1F48E} ' + mk.name + ' marble unlocked!');
    if (!notes.length) { const can = UPGRADES.find(u => save.up[u.id] < u.prices.length && save.bank >= u.prices[save.up[u.id]]) || MARBLES.find(m => !m.gems && !save.owned.includes(m.id) && save.bank >= m.price); if (can) notes.push('\u{1F6CD}️ You can buy something new in the Shop!'); }
    $('unlocks').innerHTML = notes.map(n => '<div>' + n + '</div>').join('');
    const ch = $('chest'); ch.classList.remove('open'); ch.innerHTML = '\u{1F381}<small>Tap to open!</small>';
    const lastLevel = levelIdx === NORMAL - 1;
    $('winTitle').textContent = L.bonus ? 'Coin Cave cleared!' : lastLevel ? 'You finished them all!' : ['Nice rolling!', 'Great job!', 'Perfect run!'][stars - 1];
    $('next').classList.toggle('hidden', lastLevel || L.bonus);
    show('hud', false); show('win', true); mode = 'win';
  }
  $('chest').onclick = () => {
    const ch = $('chest'); if (ch.classList.contains('open')) return; audioOn(); sfx.chest(); ch.classList.add('open');
    ch.innerHTML = '<span class="cc">\u{1FA99}</span><b>+0</b><small>bonus coins!</small>'; const b = ch.querySelector('b'), t0 = performance.now();
    (function tick() { const u = Math.min(1, (performance.now() - t0) / 900); b.textContent = '+' + Math.round(chestBonus * u); if (u < 1) requestAnimationFrame(tick); })();
  };

  function handleEvents() {
    for (const e of st.ev) {
      const k = e[0];
      if (k === 'coin') { sfx.coin(); hudCoins.textContent = st.earn; burst(e[1].s, e[1].x, e[1].y, 4, [0xffe14d, 0xffffff], 4); }
      else if (k === 'jump') sfx.jump();
      else if (k === 'gem') { const it = e[1]; sfx.gem(); burst(it.s, it.x, it.y, 22, [GEMCOL[it.k], 0xffffff], 9); shake = 0.1; save.gems[L.idx] = (save.gems[L.idx] || 0) | (1 << it.k); persist(); renderGemHud(); hintEl.textContent = 'You found a gem! \u{1F48E}'; hintEl.classList.remove('off'); hintT = 2.5; }
      else if (k === 'streak') { sfx.streak(e[1]); multEl.classList.remove('pop'); void multEl.offsetWidth; multEl.classList.add('pop'); }
      else if (k === 'ghost') { sfx.ghost(); burst(st.s, st.x, st.y, 12, [0xe9e4ff, 0xffffff], 5); }
      else if (k === 'rocket') sfx.rocket();
      else if (k === 'scrape') { sfx.scrape(); burst(st.s, st.x + Math.sign(st.drift || 1) * 0.5, st.y - 0.2, 5, [0xffffff, 0xffe14d], 3); }
      else if (k === 'funnel') sfx.funnel();
      else if (k === 'funnelOut') { sfx.land(); shake = 0.12; }
      else if (k === 'land') sfx.land();
      else if (k === 'bonk') sfx.bonk();
      else if (k === 'bump') { sfx.bump(); shake = 0.15; }
      else if (k === 'pad') sfx.pad();
      else if (k === 'boost') sfx.boost();
      else if (k === 'power') { sfx.power(); burst(st.s, st.x, st.y, 12, [POWER[e[1].type].col, 0xffffff], 6); }
      else if (k === 'check') { sfx.check(); e[1].ban.material.color.setHex(0x3ddc6a); burst(e[1].s, e[1].x, e[1].y + 3, 14, [0x3ddc6a, 0xffffff], 6); }
      else if (k === 'smash') { sfx.smash(); const o = e[1]; o.mesh.visible = false; burst(o.s, C.obX(o, st.t), o.y + 0.6, 14, [0xf08a3c, 0xffffff, 0xff4f9a], 8); shake = 0.15; }
      else if (k === 'shieldbreak') { sfx.bump(); burst(st.s, st.x, st.y, 14, [0x7fd0ff, 0xffffff], 7); }
      else if (k === 'hit' || k === 'fall') { (k === 'hit' ? sfx.hit : sfx.fall)(); if (k === 'hit') burst(st.s, st.x, st.y, 18, [0xff4d4d, 0xffffff, 0xffc61a], 8); shake = 0.25; }
      else if (k === 'hint') { hintEl.textContent = e[1]; hintEl.classList.remove('off'); hintT = 4.5; }
      else if (k === 'finish') { sfx.finish(); winT = 1.6; for (let i = 0; i < 4; i++) burst(st.s + 2, st.x + (i - 1.5) * 1.5, st.y + 2.5, 14, [0xff4d4d, 0xffe14d, 0x3ddc6a, 0x3aa0ff, 0xff5d9e], 9); }
    }
    st.ev.length = 0;
  }

  const camPos = new T.Vector3(), camLook = new T.Vector3(), camGoal = new T.Vector3(), lookGoal = new T.Vector3(), badges = {}; let camSnap = true, camH = 4.4;
  function badge(key, ch, frac) {
    let b = badges[key];
    if (frac <= 0) { if (b) { b.remove(); delete badges[key]; } return; }
    if (!b || !b.isConnected) { b = badges[key] = document.createElement('div'); b.className = 'pw'; b.innerHTML = ch + '<i></i>'; powersEl.appendChild(b); }
    b.lastElementChild.style.width = (frac * 100) + '%';
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (mode !== 'play' || !st) { last = now; return; }
    let dt = Math.min(0.05, (now - last) / 1000); last = now;
    // keyboard steering ramps up so taps give small corrections
    const kt = (keyR ? 1 : 0) - (keyL ? 1 : 0); keySteer = kt === 0 ? 0 : clamp(keySteer + kt * dt * 4, -1, 1); if (kt !== 0 && Math.sign(keySteer) !== kt) keySteer = 0;
    inp.steer = clamp(touchSteer + keySteer, -1, 1);
    acc += dt; const h = 1 / 120;
    while (acc >= h) { C.step(st, L, inp, h); inp.jump = false; acc -= h; }
    handleEvents();

    const t = st.t, r = st.giantT > 0 ? 1 : 0.5;
    // ball
    ball.visible = !st.dead && !(st.invulnT > 0 && Math.floor(t * 12) % 2 === 0);
    if (st.phaseT > 0) { ball.material.transparent = true; ball.material.opacity = 0.25 + 0.15 * Math.sin(t * 30); } else if (ball.material.opacity !== ball.userData.op) { ball.material.opacity = ball.userData.op; ball.material.transparent = ball.userData.op < 1; }
    const sc = ball.scale.x + (r * 2 - ball.scale.x) * Math.min(1, dt * 12); ball.scale.setScalar(sc);
    W(st.s, st.x, st.y, ball.position);
    if (!st.dead) {
      const q = sample(st.s), cs = Math.cos(q.th), sn = Math.sin(q.th);
      ball.rotateOnWorldAxis(_v.set(cs, 0, -sn), -st.vs * dt / r); ball.rotateOnWorldAxis(_v.set(sn, 0, cs), -st.vx * dt / r);
    }
    shieldMesh.visible = st.shield && !st.dead; shieldMesh.position.copy(ball.position); shieldMesh.scale.setScalar(sc);
    const g = st.fun ? null : C.ground(L, st.x, st.s, t, st.y - r);
    shadow.visible = !!g && !st.dead && st.y - r >= g.y - 0.1;
    if (g) { const hgt = st.y - r - g.y, k = clamp(1 - hgt / 6, 0.35, 1) * sc; put(shadow, st.s, st.x, g.y + 0.05, true); shadow.rotateX(-Math.PI / 2); shadow.scale.setScalar(k); }
    // moving things
    for (const p of L.pieces) if (p.move) p.mesh.position.copy(p.nvec).multiplyScalar(C.moveOff(p, t));
    for (const o of L.obs) {
      if (o.dead) continue;
      if (o.amp) W(o.s, C.obX(o, t), o.y, o.mesh.position);
      if (o.bar) o.bar.rotation.y = o.ph + t * o.spd;
      if (o.spin) o.spin.rotation.z = -t * 7;
      if (o.pulse > 0) { o.pulse = Math.max(0, o.pulse - dt * 5); const q = 1 + o.pulse * 0.3; o.mesh.scale.set(q, 1, q); }
    }
    for (const it of L.items) {
      if (it.got) { it.mesh.visible = false; continue; }
      if (Math.abs(it.s - st.s) > 70) continue;
      W(it.s, it.x, it.y + (it.type === 'coin' ? 0 : Math.sin(t * 3 + it.s) * 0.12), it.mesh.position);
      if (it.type === 'coin') it.mesh.rotation.y = t * 3 + it.s;
      else if (it.spinner) { it.spinner.rotation.y = t * 2.2; it.mesh.position.y += Math.sin(t * 2.5) * 0.18; }
    }
    for (const tx of scrollers) tx.offset.y = tx.boost ? -t * 1.5 : -t * 2.2;
    for (const sp of spinners) sp[0].rotation.z = t * sp[1];
    // trail behind the marble
    if (save.trail !== 'none' && ball.visible && !st.done && !st.fun) {
      trailT += dt;
      while (trailT > 0.022) {
        trailT -= 0.022; const p = trail[trailI = (trailI + 1) % trail.length]; p.m.visible = true; p.m.position.copy(ball.position);
        if (save.trail === 'rainbow') { p.max = p.life = 0.45; p.m.material.color.setHSL((t * 0.6) % 1, 0.9, 0.6); p.v.set(0, 0, 0); p.m.scale.setScalar(ball.scale.x * 1.6); }
        else if (save.trail === 'sparkle') { p.max = p.life = 0.6; p.m.material.color.setHex(Math.random() < 0.5 ? 0xffffff : 0xffe14d); p.v.set((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2); p.m.position.x += (Math.random() - 0.5) * 0.8; p.m.position.y += (Math.random() - 0.3) * 0.8; p.m.scale.setScalar(1); }
        else { p.max = p.life = 0.9; p.m.material.color.setHex(0xbfeaff); p.v.set((Math.random() - 0.5) * 0.6, 1.4, (Math.random() - 0.5) * 0.6); p.m.scale.setScalar(0.6 + Math.random() * 0.9); }
      }
    }
    for (const p of trail) { if (p.life <= 0) continue; p.life -= dt; const u = p.life / p.max; p.m.position.addScaledVector(p.v, dt);
      p.m.material.opacity = save.trail === 'bubbles' ? 0.45 * u : save.trail === 'sparkle' ? (Math.sin(p.life * 40) > 0 ? u : 0.2 * u) : 0.75 * u;
      if (save.trail === 'rainbow') p.m.scale.multiplyScalar(1 - dt * 2.5); if (save.trail === 'sparkle') { p.m.rotation.y += dt * 9; } if (p.life <= 0) p.m.visible = false; }
    for (const p of parts) { if (p.life <= 0) continue; p.life -= dt; p.v.y -= 14 * dt; p.m.position.addScaledVector(p.v, dt); p.m.rotation.x += dt * 8; p.m.rotation.y += dt * 6; if (p.life <= 0) p.m.visible = false; }

    // camera: chases from behind along the bends; hovers over funnels
    const fast = clamp(st.vs / L.D.speed - 1, 0, 0.9);
    camera.fov += (((window.innerWidth < window.innerHeight ? 78 : 60) + fast * 14) - camera.fov) * Math.min(1, dt * 4); camera.updateProjectionMatrix();
    if (st.fun) {
      const p = st.fun.p; camY += (st.y - camY) * Math.min(1, dt * 2);
      W(p.sc - 10.5, p.cx, p.y0 + 7, camGoal, true); W(p.sc + 0.5, p.cx, p.y0 - p.depth - 1, lookGoal, true);
    } else {
      camX += (st.x * 0.85 - camX) * Math.min(1, dt * 6);
      const gy = g ? g.y + 0.5 : st.y; camY += ((st.dead ? camY : Math.min(st.y, gy + 2.5)) - camY) * Math.min(1, dt * 5);
      const ahead = C.pieceAt(L, st.s + 9), yAhead = C.yAt(ahead, st.s + 9);
      lookY += ((st.dead ? lookY : clamp(yAhead - camY, -7, 4)) - lookY) * Math.min(1, dt * 3);
      const pc = C.pieceAt(L, st.s), pa = C.pieceAt(L, st.s + 4), spiralCam = !!(pc.spiral || pa.spiral), inTube = !spiralCam && (pc.tube || pa.tube);
      camH += ((inTube ? 2.2 : spiralCam ? 6.6 : 4.4) - camH) * Math.min(1, dt * 3);
      const back = (inTube ? 6.5 : 8.4) - Math.min(2.5, Math.abs(sample(st.s).b) * 8);
      W(st.s - back, camX * (inTube ? 0.5 : 1), camY + camH, camGoal, true); W(st.s + 7, camX, camY + 0.1 + lookY * 0.75, lookGoal, true);
    }
    const kc = camSnap ? 1 : Math.min(1, dt * 7); camPos.lerp(camGoal, kc); camLook.lerp(lookGoal, kc); camSnap = false;
    camera.position.copy(camPos);
    if (shake > 0) { shake -= dt; camera.position.x += (Math.random() - 0.5) * 0.25; camera.position.y += (Math.random() - 0.5) * 0.25; }
    camera.lookAt(camLook);
    renderer.render(scene, camera);

    // HUD
    barI.style.width = clamp(st.s / L.finishS * 100, 0, 100) + '%';
    const sv = clamp(inp.steer, -1, 1), half = steerEl.clientWidth / 2 - 36; knob.style.transform = 'translateX(' + (sv * half) + 'px)';
    badge('magnet', POWER.magnet.ch, st.magnetT / st.m.magnetT); badge('giant', POWER.giant.ch, st.giantT / st.m.giantT); badge('shield', POWER.shield.ch, st.shield ? 1 : 0); badge('ghost', '\u{1F47B}', st.ghost ? 1 : 0);
    const showMult = st.mult > 1 && !st.done; if (showMult !== multShown || (showMult && multEl.dataset.m != st.mult)) { multShown = showMult; multEl.classList.toggle('off', !showMult); multEl.dataset.m = st.mult; multEl.textContent = '\u00D7' + st.mult; }
    if (hintT > 0) { hintT -= dt; if (hintT <= 0) hintEl.classList.add('off'); }
    if (st.done && winT > 0) { winT -= dt; if (winT <= 0) finish(); }
  }

  /* ---------- menus ---------- */
  function renderHome() {
    document.body.style.background = '#59b8ff';
    document.querySelectorAll('.diff').forEach(b => b.classList.toggle('on', +b.dataset.d === save.diff));
    const box = $('levels'); box.innerHTML = '';
    let nextUp = -1;
    for (let i = 0; i < NORMAL; i++) if (nextUp < 0 && i < save.unlocked && !save.stars[save.diff + '_' + i]) nextUp = i;
    if (nextUp < 0) nextUp = 0;
    for (let i = 0; i < NORMAL; i++) {
      const lv = C.LEVELS[i], locked = i >= save.unlocked, s2 = save.stars[save.diff + '_' + i] || 0, gm = save.gems[i] || 0, b = document.createElement('button');
      b.className = 'lvl' + (locked ? ' lock' : '') + (i === nextUp && !locked ? ' next' : '');
      b.innerHTML = '<div class="n">' + (locked ? '\u{1F512}' : i + 1) + '</div><div class="t">' + lv.name + '</div><div class="s">' + [0, 1, 2].map(k => k < s2 ? '<b>★</b>' : '★').join('') + '</div>' +
        '<div class="g">' + [0, 1, 2].map(k => '<i class="gm' + ((gm >> k) & 1 ? ' had' : '') + '" style="--c:' + GEMCSS[k] + '"></i>').join('') + '</div>';
      if (!locked) b.onclick = () => { audioOn(); startLevel(i); };
      box.appendChild(b);
    }
    const gc = gemCount(), cave = $('cave'), caveOpen = gc >= CAVE_GEMS;
    cave.className = 'cave' + (caveOpen ? '' : ' lock');
    cave.innerHTML = caveOpen ? '⭐ Coin Cave <small>bonus level</small>' : '\u{1F512} Coin Cave <small>find ' + CAVE_GEMS + ' \u{1F48E} to open (' + gc + '/' + CAVE_GEMS + ')</small>';
    cave.onclick = caveOpen ? () => { audioOn(); startLevel(CAVE); } : null;
    $('play').onclick = () => { audioOn(); startLevel(nextUp); };
    $('bank').textContent = save.bank; $('gemBank').textContent = gc;
    $('myMarble').style.background = marbleCss(marbleOf());
    $('sound').textContent = 'Sound: ' + (save.mute ? 'Off' : 'On');
  }
  let shopTab = 'up';
  function openShop() { audioOn(); show('home', false); show('shop', true); renderShop(); }
  function buyFx(btn) { sfx.buy(); const r = btn.getBoundingClientRect(); for (let i = 0; i < 10; i++) { const c = document.createElement('i'); c.className = 'confetti'; c.style.left = (r.left + r.width / 2) + 'px'; c.style.top = (r.top + r.height / 2) + 'px'; c.style.setProperty('--dx', ((Math.random() - 0.5) * 220) + 'px'); c.style.setProperty('--dy', (-60 - Math.random() * 140) + 'px'); c.style.background = RAINBOW[i % 6]; document.body.appendChild(c); setTimeout(() => c.remove(), 900); } }
  function renderShop() {
    $('shopCoins').textContent = save.bank; $('shopGems').textContent = gemCount();
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === shopTab));
    const grid = $('shopGrid'); grid.innerHTML = '';
    const card = (icon, name, desc, extra, btnHtml, btnCls, onBuy) => {
      const d = document.createElement('div'); d.className = 'scard';
      d.innerHTML = '<div class="sicon">' + icon + '</div><div class="sname">' + name + '</div><div class="sdesc">' + desc + '</div>' + (extra || '') + '<button class="buy ' + btnCls + '">' + btnHtml + '</button>';
      const btn = d.querySelector('.buy'); if (onBuy) btn.onclick = () => onBuy(btn); grid.appendChild(d);
    };
    const price = (n, cur) => (cur === 'gem' ? '\u{1F48E} ' : '<i class="coin sm"></i> ') + n;
    if (shopTab === 'up') for (const u of UPGRADES) {
      const lvl = save.up[u.id], max = lvl >= u.prices.length, cost = u.prices[lvl], ok = !max && save.bank >= cost;
      const pips = '<div class="pips">' + u.prices.map((_, k) => '<i class="' + (k < lvl ? 'on' : '') + '"></i>').join('') + '</div>';
      card(u.icon, u.name, u.desc[Math.min(lvl, u.desc.length - 1)], pips, max ? 'MAX ✔' : price(cost), max ? 'done' : ok ? 'go' : 'no',
        ok ? btn => { save.bank -= cost; save.up[u.id]++; persist(); buyFx(btn); renderShop(); } : null);
    }
    if (shopTab === 'marbles') for (const m of MARBLES) {
      const own = ownedMarble(m), using = save.marble === m.id, ok = !own && !m.gems && save.bank >= m.price;
      const icon = '<span class="ball" style="background:' + marbleCss(m) + (m.ghost ? ';opacity:.7' : '') + '"></span>';
      card(icon, m.name + (m.gems ? ' <small class="leg">LEGENDARY</small>' : ''), m.power, '', using ? '✔ Using' : own ? 'Use' : m.gems ? '\u{1F512} find ' + m.gems + ' \u{1F48E}' : price(m.price),
        using ? 'done' : own ? 'use' : ok ? 'go' : 'no',
        using ? null : own ? () => { save.marble = m.id; persist(); sfx.check(); renderShop(); } : ok ? btn => { save.bank -= m.price; save.owned.push(m.id); save.marble = m.id; persist(); buyFx(btn); renderShop(); } : null);
    }
    if (shopTab === 'trails') for (const tr of TRAILS) {
      const own = save.trails.includes(tr.id), using = save.trail === tr.id, ok = !own && save.bank >= tr.price;
      card(tr.icon, tr.name, tr.id === 'none' ? 'Just the marble' : 'Leaves a ' + tr.name.toLowerCase().replace(' trail', '') + ' trail behind you', '',
        using ? '✔ Using' : own ? 'Use' : price(tr.price), using ? 'done' : own ? 'use' : ok ? 'go' : 'no',
        using ? null : own ? () => { save.trail = tr.id; persist(); sfx.check(); renderShop(); } : ok ? btn => { save.bank -= tr.price; save.trails.push(tr.id); save.trail = tr.id; persist(); buyFx(btn); renderShop(); } : null);
    }
  }
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => { shopTab = t.dataset.tab; renderShop(); });
  $('shopBtn').onclick = openShop; $('myMarble').onclick = () => { shopTab = 'marbles'; openShop(); };
  $('shopBack').onclick = () => { show('shop', false); renderHome(); show('home', true); };
  document.querySelectorAll('.diff').forEach(b => b.onclick = () => { save.diff = +b.dataset.d; persist(); renderHome(); });
  $('sound').onclick = () => { save.mute = !save.mute; persist(); if (!save.mute) { audioOn(); tone(660, 0.1, 'triangle', 0.14); } renderHome(); };
  $('pause').onclick = pause; $('resume').onclick = resume; $('restart').onclick = () => startLevel(levelIdx); $('quit').onclick = goHome;
  $('next').onclick = () => startLevel(Math.min(NORMAL - 1, levelIdx + 1)); $('again').onclick = () => startLevel(levelIdx); $('toHome').onclick = goHome;
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  renderHome(); requestAnimationFrame(frame);
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) {} }
  window.__info = () => { let objs = 0; scene.traverse(() => objs++); return { drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, objects: objs }; };
  window.__marble = { get st() { return st; }, get L() { return L; }, startLevel, get mode() { return mode; }, save: () => save, renderHome, openShop, finish: () => finish() };
})();
