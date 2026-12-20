'use strict';
/* ==========================================================================
   CRUCIBLE POLARISCOPE  (G1112)
   Single-screen 2D HTML5 Canvas game.  Phases 1-13 in one file.
   Each phase has its own banner so you can see (and commit) it separately.
   ========================================================================== */

/* ===== PHASE 1: Project setup + game loop ================================ */
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width;   // 960
const H = canvas.height;  // 600
const FLOOR_Y = 560;
const TAU = Math.PI * 2;
const FALLOFF = 40;       // degrees: how far away the stress lines start to glow

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rad = (d) => (d * Math.PI) / 180;
const norm360 = (a) => ((a % 360) + 360) % 360;
// The cross-filter looks identical every 90 degrees, so matching is mod 90.
function angDist90(a, b) {
  const d = (((a - b) % 90) + 90) % 90;
  return Math.min(d, 90 - d);
}
function shortestDelta(from, to) {
  return ((to - from + 540) % 360) - 180;
}
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const game = {
  state: 'menu',      // 'menu' | 'ready' | 'play' | 'win' | 'lose'
  levelIndex: 0,
  level: null,
  clock: 0,           // always-running animation clock
  timeLeft: 0,
  timeUsed: 0,
  readyTimer: 0,
  selected: -1,       // index of the selected polariscope
  loseReason: '',
};
const isPlaying = () => game.state === 'play';

let lastStamp = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastStamp) / 1000);
  lastStamp = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

/* ===== PHASE 10: Level data system ======================================= */
// target = stress angle (0-90 deg), tol = +/- window, hold = seconds to hold it
const LEVELS = [
  {
    name: 'Guided Start',
    subtitle: 'A calm corner of the smelting hall',
    tips: [
      'Rotate each cross-filter until the stress lines glow.',
      'No water and no levers here - just learn the controls.',
    ],
    timeLimit: 90,
    tutorial: true,
    water: { enabled: false },
    levers: { enabled: false },
    bridges: [
      { x: 100, y: 390, w: 300, support: 'pillar', target: 27, tol: 16, hold: 0.8 },
      { x: 560, y: 270, w: 300, support: 'hanger', target: 63, tol: 16, hold: 0.8 },
    ],
  },
  {
    name: 'Quench Hall',
    subtitle: 'The water rises every 10 seconds',
    tips: [
      'Pull a lever (keys 1-4, Space, or click) to power its lamp.',
      'The lowest lever drowns first - light bridge 1 first!',
      'Cooling slag knocks the filter off-angle and makes it drift - re-aim fast!',
      'Once it hardens into a crust, chip it off (click or X).',
    ],
    timeLimit: 55,   // tuned in Phase 20 with the balance simulator
    tutorial: false,
    water: { enabled: true, startY: 585, step: 40, interval: 10, speed: 80 },
    // Phase 20 balance: crusts every 7s, up to 3 at once, 3 chips each
    crusts: { enabled: true, first: 6, interval: 7, max: 3, cool: 3, hp: 3 },
    levers: {
      enabled: true,
      warnTime: 3,
      xs: [200, 760, 380, 580],
      bases: [530, 490, 450, 410],
    },
    bridges: [
      { x: 70,  y: 350, w: 260, support: 'pillar', target: 18, tol: 12, hold: 0.7 },
      { x: 630, y: 350, w: 260, support: 'pillar', target: 62, tol: 12, hold: 0.7 },
      { x: 70,  y: 200, w: 260, support: 'hanger', target: 41, tol: 12, hold: 0.7 },
      { x: 630, y: 200, w: 260, support: 'hanger', target: 78, tol: 12, hold: 0.7 },
    ],
  },
];

let bridges = [];

function loadLevel(index, instant) {   // instant = skip the 3-2-1 countdown (Phase 19)
  const L = LEVELS[index];
  const rng = makeRng(1234 + index * 77);
  game.levelIndex = index;
  game.level = L;
  game.timeLeft = L.timeLimit;
  game.timeUsed = 0;
  game.loseReason = '';
  game.readyTimer = instant ? 0 : 3.0;
  game.state = instant ? 'play' : 'ready';
  game.resumeState = 'play';
  game.selected = L.tutorial ? -1 : 0;
  input.drag = null;
  bridges = L.bridges.map((d, i) => createBridge(d, i, rng));
  initWater(L.water);
  initLevers(L.levers);
  initCrusts(L.crusts);
  initTutorial(L.tutorial);
  initFX();
}

/* ===== PHASE 5: Transparent bridges + stress lines (data) ================ */
function createBridge(d, id, rng) {
  let start;
  do { start = Math.floor(rng() * 360); } while (angDist90(start, d.target) < 25);
  return {
    id,
    x: d.x, y: d.y, w: d.w, h: 30,
    support: d.support,
    target: d.target, tol: d.tol, hold: d.hold,
    angle: start,            // current cross-filter angle (degrees)
    shock: 0,                // Phase 15: thermal-shock flash timer
    progress: 0,             // 0..1 highlight progress
    done: false,
    closeness: 0,            // 0..1 how near the filter is to the stress angle
    powered: true,
    locked: false,
    seed: rng() * 100,
    node: { x: d.x + d.w / 2, y: d.y - 62, r: 34 },
  };
}

/* ===== PHASE 3: Input system (keyboard + mouse rotate) =================== */
const input = {
  keys: {},
  mouse: { x: 0, y: 0, down: false },
  drag: null,   // { i, offset }
};

function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * (W / r.width), y: (e.clientY - r.top) * (H / r.height) };
}
function mouseAngle(b, p) {
  return (Math.atan2(p.y - b.node.y, p.x - b.node.x) * 180) / Math.PI;
}
function nodeAt(x, y) {
  for (const b of bridges) {
    if (Math.hypot(x - b.node.x, y - b.node.y) <= b.node.r + 12) return b.id;
  }
  return -1;
}
function selectBridge(i, byPlayer) {
  game.selected = i;
  if (byPlayer) tut.selectedByPlayer = true;
}
function selectNext(dir) {
  const n = bridges.length;
  if (!n) return;
  game.selected = game.selected < 0 ? (dir > 0 ? 0 : n - 1) : (game.selected + dir + n) % n;
  tut.selectedByPlayer = true;
}
function rotateFilter(b, delta) {
  if (b.done) return;
  b.angle = norm360(b.angle + delta);
  tut.rotated += Math.abs(delta);
}

function confirmAction() {
  if (trans.phase === 'out') return;
  if (game.state === 'menu') startLevel(0);
  else if (game.state === 'ready') game.readyTimer = 0;
  else if (game.state === 'win') {
    if (game.levelIndex < LEVELS.length - 1) startLevel(game.levelIndex + 1);
    else goMenu();
  } else if (game.state === 'lose') restartLevel();
}

function onKeyPress(code) {
  if (trans.phase === 'out') return;                 // ignore input while fading out
  if (game.state === 'menu') {
    if (code === 'Enter' || code === 'Digit1') startLevel(0);
    else if (code === 'Digit2') startLevel(1);
    return;
  }
  if (game.state === 'pause') {                      // Phase 19: pause menu keys
    if (code === 'Escape' || code === 'KeyP' || code === 'Enter') resumeGame();
    else if (code === 'KeyR') restartLevel();
    else if (code === 'KeyM') goMenu();
    return;
  }
  if (code === 'KeyM') { goMenu(); return; }
  if (code === 'KeyP' || code === 'Escape') {
    if (game.state === 'play' || game.state === 'ready') pauseGame();
    else if (code === 'Escape') goMenu();            // on win / lose screens
    return;
  }
  if (code === 'Enter') { confirmAction(); return; }
  if (code === 'KeyR') { restartLevel(); return; }   // instant restart, no countdown
  if (!isPlaying()) return;

  if (code === 'KeyQ' || code === 'ArrowUp') selectNext(-1);
  else if (code === 'KeyE' || code === 'Tab' || code === 'ArrowDown') selectNext(1);
  else if (code === 'KeyX') chipCrust(bridges[game.selected]);
  else if (code === 'Space') {
    if (levers.enabled && game.selected >= 0) toggleLever(levers.list[game.selected]);
  } else {
    const m = /^Digit([1-9])$/.exec(code);
    if (m && levers.enabled) {
      const l = levers.list[Number(m[1]) - 1];
      if (l) toggleLever(l);
    }
  }
}

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
  const wasDown = input.keys[e.code];
  input.keys[e.code] = true;
  if (!wasDown) onKeyPress(e.code);
});
window.addEventListener('keyup', (e) => { input.keys[e.code] = false; });
window.addEventListener('blur', () => {
  input.keys = {}; input.drag = null;
  if (game.state === 'play') pauseGame();            // Phase 19: auto-pause when the tab loses focus
});

canvas.addEventListener('mousedown', (e) => {
  const p = canvasPos(e);
  input.mouse.x = p.x; input.mouse.y = p.y; input.mouse.down = true;

  if (game.state === 'menu') {
    for (const btn of menuButtons) {
      if (p.x >= btn.x && p.x <= btn.x + btn.w && p.y >= btn.y && p.y <= btn.y + btn.h) { startLevel(btn.level); return; }
    }
    return;
  }
  if (game.state === 'pause') { pauseClick(p.x, p.y); return; }
  if (game.state === 'win' || game.state === 'lose' || game.state === 'ready') { confirmAction(); return; }
  if (!isPlaying()) return;

  if (leverClick(p.x, p.y)) return;
  if (crustClick(p.x, p.y)) return;
  const i = nodeAt(p.x, p.y);
  if (i >= 0) {
    selectBridge(i, true);
    const b = bridges[i];
    if (!b.done) input.drag = { i, offset: b.angle - mouseAngle(b, p) };
  }
});
window.addEventListener('mousemove', (e) => {
  const p = canvasPos(e);
  input.mouse.x = p.x; input.mouse.y = p.y;
  if (input.drag && isPlaying()) {
    const b = bridges[input.drag.i];
    if (!b || b.done) { input.drag = null; return; }
    if (Math.hypot(p.x - b.node.x, p.y - b.node.y) < 8) return; // too close to centre: angle is noisy
    const next = norm360(mouseAngle(b, p) + input.drag.offset);
    tut.rotated += Math.abs(shortestDelta(b.angle, next));
    b.angle = next;
  }
});
window.addEventListener('mouseup', () => { input.mouse.down = false; input.drag = null; });
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!isPlaying()) return;
  const b = bridges[game.selected];
  if (!b || b.done) return;
  const dir = Math.sign(e.deltaY || e.deltaX);
  rotateFilter(b, dir * (e.shiftKey ? 1 : 4));
}, { passive: false });

function handleHeldKeys(dt) {
  const b = bridges[game.selected];
  if (!b || b.done) return;
  const fine = input.keys.ShiftLeft || input.keys.ShiftRight;
  const speed = fine ? 28 : 100; // degrees per second
  let dir = 0;
  if (input.keys.KeyA || input.keys.ArrowLeft) dir -= 1;
  if (input.keys.KeyD || input.keys.ArrowRight) dir += 1;
  if (dir) rotateFilter(b, dir * speed * dt);
}

/* ===== PHASE 6: Highlight logic ========================================== */
function isBridgeBlocked(b) {
  // Phase 14: a hardened slag crust blocks the light on its bridge
  return crusts.some((c) => c.bridge === b.id && c.state === 'hard');
}

function updateBridges(dt) {
  for (const b of bridges) {
    if (b.shock > 0) b.shock = Math.max(0, b.shock - dt);
    const d = angDist90(b.angle, b.target);
    b.closeness = clamp(1 - d / FALLOFF, 0, 1);
    b.blocked = isBridgeBlocked(b);
    b.powered = isBridgePowered(b.id) && !b.blocked;
    b.locked = b.powered && d <= b.tol;
    if (b.done) { b.progress = 1; continue; }
    if (b.locked) b.progress = Math.min(1, b.progress + dt / b.hold);
    else b.progress = Math.max(0, b.progress - dt / (b.hold * 2));
    if (b.progress >= 1) { b.done = true; b.progress = 1; fxBridgeLit(b); }
  }
}

/* ===== PHASE 12: Rising water ============================================ */
const water = {
  enabled: false, y: H + 40, targetY: H + 40,
  step: 40, interval: 10, speed: 80, timer: 10, ticks: 0, flash: 0,
};
function initWater(cfg) {
  if (!cfg || !cfg.enabled) {
    Object.assign(water, { enabled: false, y: H + 40, targetY: H + 40, ticks: 0, flash: 0 });
    return;
  }
  Object.assign(water, {
    enabled: true, y: cfg.startY, targetY: cfg.startY,
    step: cfg.step, interval: cfg.interval, speed: cfg.speed,
    timer: cfg.interval, ticks: 0, flash: 0,
  });
}
function updateWater(dt) {
  if (!water.enabled) return;
  water.timer -= dt;
  if (water.timer <= 0) {            // every 10 seconds
    water.timer += water.interval;
    water.ticks++;
    water.targetY -= water.step;
    water.flash = 0.6;
    fxWaterTick();
  }
  if (water.flash > 0) water.flash -= dt;
  if (water.y > water.targetY) water.y = Math.max(water.targetY, water.y - water.speed * dt);
}

/* ===== PHASE 13: Lower control levers + 10-second submerge =============== */
const levers = { enabled: false, list: [], warnTime: 3 };

function initLevers(cfg) {
  levers.list = [];
  levers.enabled = !!(cfg && cfg.enabled);
  if (!levers.enabled) return;
  levers.warnTime = cfg.warnTime;
  bridges.forEach((b, i) => {
    levers.list.push({
      id: i, bridge: i,
      x: cfg.xs[i], y: cfg.bases[i],   // y = base of the lever (lower = drowns sooner)
      w: 26, h: 54,
      on: false, submerged: false,
    });
  });
}
function leverRect(l) { return { x: l.x - l.w / 2 - 6, y: l.y - l.h - 8, w: l.w + 12, h: l.h + 24 }; }
function toggleLever(l) {
  if (!l || l.submerged) return false;   // can't touch a drowned lever
  l.on = !l.on;
  fxLever(l);
  if (l.on) selectBridge(l.bridge, false);
  return true;
}
function leverClick(mx, my) {
  if (!levers.enabled) return false;
  for (const l of levers.list) {
    const r = leverRect(l);
    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) return toggleLever(l);
  }
  return false;
}
// Phase 6 calls this: a bridge's lamp only works while its lever is on and dry.
function isBridgePowered(i) {
  if (!levers.enabled) return true;
  const l = levers.list[i];
  return !l || (l.on && !l.submerged);
}
function updateLevers() {
  if (!levers.enabled) return;
  for (const l of levers.list) {
    if (!l.submerged && water.y < l.y - 14) {   // water covers the lever base
      l.submerged = true;
      l.on = false;                              // power lost
      fxSubmerge(l);
      if (!bridges[l.bridge].done && game.state === 'play') {
        lose(`LEVER ${l.id + 1} DROWNED`);
        return;
      }
    }
  }
}

/* ===== PHASE 14: Cooling slag crusts (hazard) ============================ */
// A patch of molten slag lands on a bridge, COOLS for a few seconds (orange),
// then HARDENS (dark) and blocks that bridge until you chip it off.
// Finish a bridge while the slag is still cooling to avoid the crust entirely.
const crustCfg = {
  enabled: false, first: 7, interval: 9, max: 2, cool: 3.5, hp: 2,
  kickMin: 40, kickMax: 70,   // Phase 15: degrees the filter is knocked when slag lands
  drift: 10,                  // Phase 15: degrees/second the filter drifts while slag cools
};
const crusts = [];   // { bridge, u (0..1 along bridge), state: 'cooling'|'hard', t, hp }
let crustTimer = 0;

function initCrusts(cfg) {
  crusts.length = 0;
  crustCfg.enabled = !!(cfg && cfg.enabled);
  if (!crustCfg.enabled) return;
  Object.assign(crustCfg, cfg);
  crustTimer = cfg.first;
}
function spawnCrust() {
  const free = bridges.filter((b) => !b.done && !crusts.some((c) => c.bridge === b.id));
  if (!free.length) return;
  const b = free[Math.floor(Math.random() * free.length)];
  const dir = Math.random() < 0.5 ? -1 : 1;
  crusts.push({ bridge: b.id, u: 0.25 + Math.random() * 0.5, state: 'cooling', t: 0, hp: crustCfg.hp, dir });
  shockBridge(b, dir);
  fxCrustLanding(b, crusts[crusts.length - 1]);
}

/* ===== PHASE 15: Crust repositioning (forced filter moves) =============== */
// 1) Thermal shock: when slag lands, the cross-filter is knocked off its angle
//    and the highlight progress is lost.
// 2) Drift: while the slag is still cooling, the filter keeps creeping the same
//    way, so you must keep re-aiming until the bridge is lit (or the crust hardens).
function shockBridge(b, dir) {
  // random kick of kickMin..kickMax degrees; retry (alternating direction) so the
  // shock never lands the filter near the answer by luck
  let next = b.angle;
  for (let i = 0; i < 80; i++) {
    // (if the filter sits ~45deg off, every full-size kick lands near the answer, so fall back to a smaller kick)
    const lo = i < 40 ? crustCfg.kickMin : 15, hi = i < 40 ? crustCfg.kickMax : 35;
    const kick = lo + Math.random() * (hi - lo);
    next = norm360(b.angle + (i % 2 ? -dir : dir) * kick);
    if (angDist90(next, b.target) >= 25) break;
  }
  b.angle = next;
  b.progress = 0;
  b.shock = 0.8;
  fxShock(b);
}
function driftFilters(dt) {
  for (const c of crusts) {
    if (c.state !== 'cooling') continue;
    const b = bridges[c.bridge];
    if (b.done) continue;
    // the filter always creeps AWAY from the stress angle, so you must keep steering back
    const s = ((((b.angle - b.target) % 90) + 135) % 90) - 45;   // -45..45
    b.angle = norm360(b.angle + (s >= 0 ? 1 : -1) * crustCfg.drift * dt);
  }
}
function updateCrusts(dt) {
  if (!crustCfg.enabled) return;
  crustTimer -= dt;
  if (crustTimer <= 0) {
    crustTimer += crustCfg.interval;
    if (crusts.length < crustCfg.max) spawnCrust();
  }
  driftFilters(dt);
  for (const c of crusts) {
    c.t += dt;
    if (c.state === 'cooling' && c.t >= crustCfg.cool) { c.state = 'hard'; c.t = 0; fxHarden(c); }
  }
  for (let i = crusts.length - 1; i >= 0; i--) {
    if (bridges[crusts[i].bridge].done) crusts.splice(i, 1);   // lit in time: crust is gone
  }
}
function crustRect(c) {
  const b = bridges[c.bridge];
  return { x: b.x + b.w * c.u - 28, y: b.y - 8, w: 56, h: b.h + 16 };
}
function chipCrust(b) {
  if (!b) return false;
  const c = crusts.find((v) => v.bridge === b.id && v.state === 'hard');
  if (!c) return false;
  c.hp--;
  fxChip(c, c.hp <= 0);
  if (c.hp <= 0) crusts.splice(crusts.indexOf(c), 1);
  return true;
}
function crustClick(mx, my) {
  for (const c of crusts) {
    if (c.state !== 'hard') continue;
    const r = crustRect(c);
    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
      selectBridge(c.bridge, false);
      return chipCrust(bridges[c.bridge]);
    }
  }
  return false;
}
function drawCrusts(b) {
  for (const c of crusts) {
    if (c.bridge !== b.id) continue;
    const cx = b.x + b.w * c.u, cy = b.y + b.h / 2;
    if (c.state === 'cooling') {
      const f = clamp(c.t / crustCfg.cool, 0, 1);
      const pulse = 0.8 + Math.sin(game.clock * 8) * 0.2;
      const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
      g.addColorStop(0, `rgba(255,${Math.round(lerp(230, 110, f))},60,${0.95 * pulse})`);
      g.addColorStop(1, 'rgba(200,60,20,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, 20 + 10 * f, 16, 0, 0, TAU); ctx.fill();
      text('COOLING', cx, b.y - 9, { size: 10, bold: true, align: 'center', color: '#ff9a40', alpha: 0.6 + 0.4 * pulse });
    } else {
      ctx.beginPath();
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * TAU;
        const rad2 = 22 + ((i * 7 + Math.round(c.u * 10)) % 5) * 2.2;
        const px = cx + Math.cos(a) * rad2, py = cy + Math.sin(a) * rad2 * 0.62;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = '#2a2522'; ctx.fill();
      ctx.strokeStyle = '#6b5648'; ctx.lineWidth = 2; ctx.stroke();
      if (c.hp < crustCfg.hp) {
        ctx.strokeStyle = '#ff9a40'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(cx - 12, cy - 8); ctx.lineTo(cx - 2, cy); ctx.lineTo(cx + 6, cy - 4); ctx.lineTo(cx + 14, cy + 8); ctx.stroke();
      }
      text('CLICK / X', cx, b.y - 9, { size: 10, bold: true, align: 'center', color: '#ffcf70' });
    }
  }
}

/* ===== PHASE 17: Collisions, particles and visual effects ================ */
// Collision helpers (circle-vs-rect for falling slag, point-vs-rect for clicks)
function pointInRect(px, py, r) { return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h; }
function circleRect(cx, cy, cr, rx, ry, rw, rh) {
  const nx = clamp(cx, rx, rx + rw), ny = clamp(cy, ry, ry + rh);
  return (cx - nx) * (cx - nx) + (cy - ny) * (cy - ny) <= cr * cr;
}

const fx = { parts: [], popups: [], shake: 0 };
const FX_MAX = 450;
function initFX() { fx.parts.length = 0; fx.popups.length = 0; fx.shake = 0; }
function addShake(a) { fx.shake = Math.max(fx.shake, a); }

function burst(x, y, n, o) {
  for (let i = 0; i < n && fx.parts.length < FX_MAX; i++) {
    const a = o.angle === undefined ? Math.random() * TAU : o.angle + (Math.random() - 0.5) * (o.spread || TAU);
    const sp = lerp(o.min, o.max, Math.random());
    const life = lerp(o.lifeMin || 0.4, o.lifeMax || 0.9, Math.random());
    fx.parts.push({
      kind: o.kind || 'spark', x, y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      grav: o.grav === undefined ? 300 : o.grav, drag: o.drag === undefined ? 0.4 : o.drag,
      life, max: life, size: lerp(o.sizeMin || 1.5, o.sizeMax || 3.5, Math.random()),
      color: Array.isArray(o.color) ? o.color[Math.floor(Math.random() * o.color.length)] : (o.color || '#ffcf70'),
    });
  }
}
function popup(x, y, str, color, size) {
  fx.popups.push({ x, y, str, color: color || '#ffcf70', size: size || 16, t: 0, max: 1.1 });
}
function spawnDrop(x, y, vx) {
  if (fx.parts.length >= FX_MAX) return;
  fx.parts.push({ kind: 'drop', x, y, vx, vy: -40 + Math.random() * 60, grav: 520, drag: 0, life: 3, max: 3, size: 3.5, color: '#ff9a30' });
}
function steam(x, y, n) {
  burst(x, y, n, { kind: 'steam', angle: -Math.PI / 2, spread: 0.9, min: 10, max: 38, grav: -30, drag: 0.8, lifeMin: 0.7, lifeMax: 1.4, sizeMin: 4, sizeMax: 9, color: '#cfe3f5' });
}
const SPARK_COLORS = ['#fff0b0', '#ffcf70', '#ff9a30', '#ff6a1a'];

function updateFX(dt) {
  fx.shake = Math.max(0, fx.shake - dt * 22);
  for (let i = fx.parts.length - 1; i >= 0; i--) {
    const p = fx.parts[i];
    p.life -= dt;
    p.vy += p.grav * dt;
    const k = Math.max(0, 1 - p.drag * dt);
    p.vx *= k; if (p.kind !== 'drop') p.vy *= k;
    p.x += p.vx * dt; p.y += p.vy * dt;
    let dead = p.life <= 0;
    if (!dead && p.kind === 'drop') {
      // collision: molten drop vs water surface
      if (water.enabled && p.y >= water.y) {
        steam(p.x, water.y, 3); burst(p.x, water.y, 4, { kind: 'drip', angle: -Math.PI / 2, spread: 1.2, min: 40, max: 90, color: '#9fd8ff', lifeMin: 0.3, lifeMax: 0.5 });
        dead = true;
      }
      // collision: molten drop vs glass bridge
      if (!dead) {
        for (const b of bridges) {
          if (circleRect(p.x, p.y, p.size, b.x, b.y, b.w, b.h)) {
            burst(p.x, b.y, 8, { angle: -Math.PI / 2, spread: 2.2, min: 50, max: 150, color: SPARK_COLORS, lifeMin: 0.25, lifeMax: 0.5 });
            dead = true; break;
          }
        }
      }
      if (!dead && p.y > FLOOR_Y) dead = true;
    }
    if (dead) fx.parts.splice(i, 1);
  }
  for (let i = fx.popups.length - 1; i >= 0; i--) {
    const q = fx.popups[i];
    q.t += dt; q.y -= 34 * dt;
    if (q.t >= q.max) fx.popups.splice(i, 1);
  }
}
function drawParticles() {
  for (const p of fx.parts) {
    const a = clamp(p.life / p.max, 0, 1);
    if (p.kind === 'steam') {
      ctx.globalAlpha = a * 0.3; ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1 + 1.6 * (1 - a)), 0, TAU); ctx.fill();
    } else if (p.kind === 'drop') {
      ctx.globalAlpha = 1; ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      ctx.globalAlpha = 0.35; ctx.fillRect(p.x - 1, p.y - 14, 2, 12);
    } else if (p.kind === 'confetti') {
      ctx.globalAlpha = Math.min(1, a * 2); ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size * 1.6, p.size);
    } else if (p.kind === 'chip') {
      ctx.globalAlpha = a; ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    } else {
      ctx.globalAlpha = a; ctx.fillStyle = p.color;
      ctx.globalCompositeOperation = 'lighter';
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * a), 0, TAU); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  ctx.globalAlpha = 1;
}
function drawPopups() {
  for (const q of fx.popups) {
    const a = 1 - q.t / q.max;
    text(q.str, q.x, q.y, { size: q.size, bold: true, align: 'center', color: q.color, alpha: clamp(a * 1.6, 0, 1), shadow: '#000', blur: 6 });
  }
}
function applyShake() {
  if (fx.shake > 0.05) ctx.translate((Math.random() - 0.5) * 2 * fx.shake, (Math.random() - 0.5) * 2 * fx.shake);
}

// ---- effect triggers (called from the gameplay code above) ----
function fxBridgeLit(b) {
  burst(b.node.x, b.node.y, 26, { min: 60, max: 220, color: SPARK_COLORS, lifeMin: 0.4, lifeMax: 1.0 });
  burst(b.x + b.w / 2, b.y + b.h / 2, 18, { angle: -Math.PI / 2, spread: 2.6, min: 50, max: 170, color: ['#fff0b0', '#9fd8ff'], lifeMin: 0.5, lifeMax: 1.1 });
  popup(b.node.x, b.node.y - b.node.r - 26, 'LIT!', '#ffcf70', 20);
  addShake(3);
}
function fxLever(l) {
  burst(l.x, l.y - l.h + 6, l.on ? 12 : 6, { min: 40, max: 140, color: l.on ? SPARK_COLORS : ['#9a8878', '#6b5648'], lifeMin: 0.25, lifeMax: 0.55 });
}
function fxSubmerge(l) {
  burst(l.x, water.y, 22, { kind: 'drip', angle: -Math.PI / 2, spread: 1.6, min: 80, max: 200, color: ['#9fd8ff', '#4aa3ff'], lifeMin: 0.4, lifeMax: 0.8, grav: 420 });
  steam(l.x, water.y, 6);
  addShake(6);
}
function fxWaterTick() {
  for (let i = 0; i < 18; i++) {
    burst(Math.random() * W, water.y, 1, { kind: 'drip', angle: -Math.PI / 2, spread: 0.8, min: 50, max: 130, color: '#9fd8ff', lifeMin: 0.3, lifeMax: 0.6, grav: 380 });
  }
  addShake(3);
}
function fxShock(b) {
  burst(b.node.x, b.node.y, 20, { min: 80, max: 240, color: ['#ff5040', '#ff9a30', '#ffcf70'], lifeMin: 0.3, lifeMax: 0.7 });
  addShake(5);
}
function fxCrustLanding(b, c) {
  const cx = b.x + b.w * c.u;
  for (let i = 0; i < 5; i++) spawnDrop(cx + (Math.random() - 0.5) * 40, b.y - 90 - Math.random() * 40, (Math.random() - 0.5) * 50);
}
function fxHarden(c) {
  const b = bridges[c.bridge];
  steam(b.x + b.w * c.u, b.y + b.h / 2, 7);
}
function fxChip(c, cleared) {
  const b = bridges[c.bridge];
  const x = b.x + b.w * c.u, y = b.y + b.h / 2;
  burst(x, y, cleared ? 22 : 10, { kind: 'chip', min: 60, max: 200, color: ['#2a2522', '#6b5648', '#ff9a40'], lifeMin: 0.4, lifeMax: 0.9, grav: 500, sizeMin: 2, sizeMax: 4.5 });
  popup(x, b.y - 16, cleared ? 'CLEARED!' : 'CRACK!', cleared ? '#9fffb0' : '#ffb347', cleared ? 16 : 14);
  addShake(cleared ? 4 : 2);
}
function fxWin() {
  for (let i = 0; i < 140 && fx.parts.length < FX_MAX; i++) {
    fx.parts.push({
      kind: 'confetti', x: Math.random() * W, y: -10 - Math.random() * 120,
      vx: (Math.random() - 0.5) * 80, vy: 40 + Math.random() * 120, grav: 90, drag: 0.1,
      life: 3 + Math.random() * 2, max: 5, size: 3 + Math.random() * 3,
      color: ['#ffcf70', '#ff9a30', '#9fd8ff', '#9fffb0', '#fff0b0'][Math.floor(Math.random() * 5)],
    });
  }
}
function fxLose() {
  addShake(14);
  burst(W / 2, H / 2, 40, { min: 100, max: 320, color: ['#ff5040', '#ff9a30', '#6b5648'], lifeMin: 0.5, lifeMax: 1.2 });
}

/* ===== PHASE 11: Level 1 tutorial hints ================================== */
const tut = { active: false, step: 0, rotated: 0, selectedByPlayer: false };
const TUT_TEXT = [
  ['STEP 1 / 4  -  SELECT A POLARISCOPE', 'Click a dial (or press Q / E) to select it.'],
  ['STEP 2 / 4  -  ROTATE THE CROSS-FILTER', 'Drag around the dial, scroll the mouse wheel, or hold A / D.'],
  ['STEP 3 / 4  -  FIND THE STRESS LINES', 'Lines glow brighter near the right angle. Hold it until the ring fills.'],
  ['STEP 4 / 4  -  LIGHT THE REST', 'Nice! Select the next bridge and repeat before time runs out.'],
];
function initTutorial(active) {
  tut.active = !!active; tut.step = 0; tut.rotated = 0; tut.selectedByPlayer = false;
}
function updateTutorial() {
  if (!tut.active) return;
  const doneCount = bridges.filter((b) => b.done).length;
  if (tut.step === 0 && tut.selectedByPlayer) tut.step = 1;
  else if (tut.step === 1 && tut.rotated > 45) tut.step = 2;
  else if (tut.step === 2 && doneCount > 0) tut.step = 3;
}

/* ===== PHASE 19: Instant restart, level transitions and pause ============ */
// Fade transition: fade OUT (callback runs at full black) then fade IN.
const trans = { phase: 'none', t: 0, dur: 0.22, alpha: 0, cb: null };
function transitionTo(cb) {
  if (trans.phase === 'out') return;
  trans.phase = 'out'; trans.t = 0; trans.cb = cb;
}
function updateTrans(dt) {
  if (trans.phase === 'none') return;
  trans.t += dt;
  if (trans.phase === 'out') {
    trans.alpha = clamp(trans.t / trans.dur, 0, 1);
    if (trans.t >= trans.dur) {
      const cb = trans.cb; trans.cb = null;
      trans.phase = 'in'; trans.t = 0; trans.alpha = 1;
      if (cb) cb();
    }
  } else {
    trans.alpha = clamp(1 - trans.t / trans.dur, 0, 1);
    if (trans.t >= trans.dur) { trans.phase = 'none'; trans.alpha = 0; }
  }
}
function drawTrans() {
  if (trans.alpha <= 0) return;
  ctx.fillStyle = `rgba(8,3,2,${trans.alpha})`;
  ctx.fillRect(0, 0, W, H);
}

function startLevel(i) {                                           // fade + 3-2-1 intro
  if (!isUnlocked(i)) { game.lockMsg = 2.0; return; }              // level lock: clear the previous level first
  transitionTo(() => loadLevel(i));
}
function goMenu() {
  transitionTo(() => { game.state = 'menu'; input.drag = null; input.keys = {}; });
}
// INSTANT restart: no countdown, no fade-out; just a quick flash so you see it happened.
function restartLevel() {
  loadLevel(game.levelIndex, true);
  trans.phase = 'in'; trans.t = trans.dur * 0.5; trans.alpha = 0.5; trans.cb = null;
}

function pauseGame() {
  if (game.state !== 'play' && game.state !== 'ready') return;
  game.resumeState = game.state;
  game.state = 'pause';
  input.drag = null; input.keys = {};
  fx.shake = 0;
}
function resumeGame() {
  if (game.state !== 'pause') return;
  game.state = game.resumeState || 'play';
  input.keys = {};
}

const pauseButtons = [
  { id: 'resume',  label: 'RESUME',    key: 'P / Esc', x: W / 2 - 130, y: 268, w: 260, h: 46 },
  { id: 'restart', label: 'RESTART',   key: 'R',       x: W / 2 - 130, y: 324, w: 260, h: 46 },
  { id: 'menu',    label: 'MAIN MENU', key: 'M',       x: W / 2 - 130, y: 380, w: 260, h: 46 },
];
function pauseClick(px, py) {
  for (const b of pauseButtons) {
    if (!pointInRect(px, py, b)) continue;
    if (b.id === 'resume') resumeGame();
    else if (b.id === 'restart') restartLevel();
    else goMenu();
    return true;
  }
  return false;
}
function drawPause() {
  dim(0.68);
  rr(W / 2 - 200, 140, 400, 330, 14);
  ctx.fillStyle = 'rgba(18,10,7,0.96)'; ctx.fill();
  ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 2.5; ctx.stroke();
  text('PAUSED', W / 2, 202, { size: 42, bold: true, align: 'center', color: '#ffcf70', shadow: '#ff9a30', blur: 18 });
  text(`Level ${game.levelIndex + 1} - ${game.level.name}`, W / 2, 238, { size: 13, align: 'center', color: '#9fd8ff' });
  for (const b of pauseButtons) {
    const hot = pointInRect(input.mouse.x, input.mouse.y, b);
    rr(b.x, b.y, b.w, b.h, 9);
    ctx.fillStyle = hot ? 'rgba(255,140,40,0.35)' : 'rgba(30,18,12,0.9)'; ctx.fill();
    ctx.strokeStyle = hot ? '#ffcf70' : 'rgba(255,190,90,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
    text(b.label, b.x + 20, b.y + 29, { size: 16, bold: true, color: '#ffb347' });
    text(b.key, b.x + b.w - 16, b.y + 29, { size: 12, align: 'right', color: '#9a8878' });
  }
  text('Game also pauses when you switch tabs', W / 2, 452, { size: 11, align: 'center', color: '#6b5648' });
}

/* ===== PHASE 9: Win and lose ============================================= */
// Phase 20: best times saved in the browser (silently skipped if storage is blocked)
function loadBest(i) {
  try { const v = parseFloat(window.localStorage.getItem('crucible.best.' + i)); return v > 0 ? v : null; }
  catch (e) { return null; }
}
function saveBest(i, t) {
  try { window.localStorage.setItem('crucible.best.' + i, String(t)); } catch (e) { /* storage blocked */ }
}
// Level lock: level N+1 opens once level N has been cleared (remembered in the browser,
// with an in-memory fallback so it still works if storage is blocked)
function isUnlocked(i) {
  if (i <= 0) return true;
  return loadBest(i - 1) !== null || !!(game.cleared && game.cleared[i - 1]);
}
function win() {
  game.state = 'win'; input.drag = null; fxWin();
  game.cleared = game.cleared || {};
  game.cleared[game.levelIndex] = true;
  const prev = loadBest(game.levelIndex);
  game.newBest = prev === null || game.timeUsed < prev;
  game.best = game.newBest ? game.timeUsed : prev;
  if (game.newBest) saveBest(game.levelIndex, game.timeUsed);
}
function lose(reason) { game.state = 'lose'; game.loseReason = reason; input.drag = null; fxLose(); }
function checkEnd() {
  if (game.state !== 'play') return;
  if (bridges.every((b) => b.done)) { win(); return; }
  if (game.timeLeft <= 0) { game.timeLeft = 0; lose('TIME UP'); }
}

/* ===== PHASE 8: Game states - update ===================================== */
function update(dt) {
  game.clock += dt;
  if (game.lockMsg > 0) game.lockMsg -= dt;
  updateTrans(dt);
  if (game.state === 'pause') return;   // Phase 19: timers, water, crusts and particles all freeze
  updateEmbers(dt);
  updateFX(dt);          // runs in every state so confetti and shake finish on win/lose
  if (game.state === 'ready') {
    game.readyTimer -= dt;
    if (game.readyTimer <= 0) game.state = 'play';
    return;
  }
  if (game.state !== 'play') return;

  game.timeUsed += dt;
  game.timeLeft -= dt;
  handleHeldKeys(dt);
  updateBridges(dt);
  updateWater(dt);
  updateLevers();
  updateCrusts(dt);
  updateTutorial();
  checkEnd();
}

/* ===== PHASE 2: Foundry hall scene ======================================= */
const bg = document.createElement('canvas');
bg.width = W; bg.height = H;

function buildBackground() {
  const c = bg.getContext('2d');
  const rnd = makeRng(99);

  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0c0605');
  g.addColorStop(0.55, '#1f0e08');
  g.addColorStop(1, '#3d170a');
  c.fillStyle = g; c.fillRect(0, 0, W, H);

  // bricks
  const bh = 22, bw = 54;
  for (let row = 0; row * bh < FLOOR_Y; row++) {
    const off = (row % 2) * (bw / 2);
    for (let x = -off; x < W; x += bw) {
      c.fillStyle = `rgba(120,50,25,${0.05 + rnd() * 0.07})`;
      c.fillRect(x + 1, row * bh + 1, bw - 2, bh - 2);
    }
  }
  c.strokeStyle = 'rgba(0,0,0,0.35)'; c.lineWidth = 1;
  for (let row = 0; row * bh <= FLOOR_Y; row++) {
    c.beginPath(); c.moveTo(0, row * bh + 0.5); c.lineTo(W, row * bh + 0.5); c.stroke();
    const off = (row % 2) * (bw / 2);
    for (let x = -off; x < W; x += bw) {
      c.beginPath(); c.moveTo(x + 0.5, row * bh); c.lineTo(x + 0.5, row * bh + bh); c.stroke();
    }
  }

  // side columns
  for (const cx of [0, W - 34]) {
    const cg = c.createLinearGradient(cx, 0, cx + 34, 0);
    cg.addColorStop(0, '#171110'); cg.addColorStop(0.5, '#2c2220'); cg.addColorStop(1, '#171110');
    c.fillStyle = cg; c.fillRect(cx, 0, 34, FLOOR_Y);
    c.fillStyle = 'rgba(0,0,0,0.4)';
    for (let y = 70; y < FLOOR_Y; y += 70) c.fillRect(cx, y, 34, 5);
    c.fillStyle = '#6b5648';
    for (let y = 60; y < FLOOR_Y; y += 70) {
      c.beginPath(); c.arc(cx + 8, y, 2, 0, TAU); c.arc(cx + 26, y, 2, 0, TAU); c.fill();
    }
  }

  // ceiling girder with cross bracing
  const gg = c.createLinearGradient(0, 0, 0, 54);
  gg.addColorStop(0, '#1a1413'); gg.addColorStop(1, '#2d2420');
  c.fillStyle = gg; c.fillRect(0, 0, W, 54);
  c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 3;
  for (let x = 0; x < W; x += 54) {
    c.beginPath(); c.moveTo(x, 4); c.lineTo(x + 54, 50); c.moveTo(x + 54, 4); c.lineTo(x, 50); c.stroke();
  }
  c.fillStyle = '#4a3b33'; c.fillRect(0, 50, W, 4);
  c.fillStyle = '#6b5648';
  for (let x = 14; x < W; x += 54) { c.beginPath(); c.arc(x, 51.5, 1.6, 0, TAU); c.fill(); }

  // floor plate
  const fg = c.createLinearGradient(0, FLOOR_Y, 0, H);
  fg.addColorStop(0, '#2c211c'); fg.addColorStop(1, '#0f0a08');
  c.fillStyle = fg; c.fillRect(0, FLOOR_Y, W, H - FLOOR_Y);
  c.fillStyle = 'rgba(255,110,40,0.55)'; c.fillRect(0, FLOOR_Y, W, 2);
  c.fillStyle = '#6b5648';
  for (let x = 20; x < W; x += 40) {
    c.beginPath(); c.arc(x, FLOOR_Y + 14, 2, 0, TAU); c.arc(x, FLOOR_Y + 30, 2, 0, TAU); c.fill();
  }
  c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 2;
  for (let x = 0; x < W; x += 120) { c.beginPath(); c.moveTo(x, FLOOR_Y); c.lineTo(x, H); c.stroke(); }
}

const embers = [];
function newEmber(randomY) {
  return {
    x: 300 + Math.random() * 360,
    y: randomY ? 120 + Math.random() * 400 : 450,
    vx: (Math.random() - 0.5) * 16,
    vy: -(18 + Math.random() * 40),
    life: randomY ? Math.random() : 1,
    size: 1 + Math.random() * 2.2,
  };
}
function initEmbers() { for (let i = 0; i < 46; i++) embers.push(newEmber(true)); }
function updateEmbers(dt) {
  for (const e of embers) {
    e.x += (e.vx + Math.sin(game.clock * 2 + e.y * 0.05) * 8) * dt;
    e.y += e.vy * dt;
    e.life -= dt * 0.35;
    // collision: an ember that meets the rising water sizzles out
    if (water.enabled && e.y >= water.y && Math.random() < 0.15) steam(e.x, water.y, 1);
    if (e.life <= 0 || e.y < 60 || (water.enabled && e.y >= water.y)) Object.assign(e, newEmber(false));
  }
}
function drawEmbers() {
  for (const e of embers) {
    ctx.globalAlpha = clamp(e.life, 0, 1) * 0.9;
    ctx.fillStyle = e.life > 0.5 ? '#ffd27a' : '#ff7a2a';
    ctx.fillRect(e.x, e.y, e.size, e.size);
  }
  ctx.globalAlpha = 1;
}

function drawCrucible() {
  const t = game.clock;
  // ladle housing + slag stream
  ctx.fillStyle = '#241c18'; ctx.fillRect(452, 54, 56, 24);
  ctx.fillStyle = '#ff8a2a'; ctx.fillRect(468, 74, 24, 4);
  const sx = 480 + Math.sin(t * 3) * 1.5;
  const top = 78, bottom = 452;
  const sg = ctx.createLinearGradient(0, top, 0, bottom);
  sg.addColorStop(0, '#ffd27a'); sg.addColorStop(1, '#ff6a1a');
  ctx.strokeStyle = sg; ctx.lineCap = 'round';
  ctx.lineWidth = 8 + Math.sin(t * 5) * 1.5;
  ctx.beginPath(); ctx.moveTo(sx, top); ctx.lineTo(sx + Math.sin(t * 2) * 2, bottom); ctx.stroke();
  ctx.save(); ctx.globalAlpha = 0.22; ctx.lineWidth = 24; ctx.stroke(); ctx.restore();

  // bowl
  const bowl = ctx.createLinearGradient(420, 0, 540, 0);
  bowl.addColorStop(0, '#1b1411'); bowl.addColorStop(0.5, '#3a2c25'); bowl.addColorStop(1, '#1b1411');
  ctx.beginPath();
  ctx.moveTo(420, 452); ctx.lineTo(540, 452); ctx.lineTo(522, FLOOR_Y); ctx.lineTo(438, FLOOR_Y);
  ctx.closePath(); ctx.fillStyle = bowl; ctx.fill();
  ctx.strokeStyle = '#5a463a'; ctx.lineWidth = 2; ctx.stroke();

  // molten surface
  const mg = ctx.createRadialGradient(480, 452, 4, 480, 452, 62);
  mg.addColorStop(0, '#fff0b0'); mg.addColorStop(0.5, '#ff9a2a'); mg.addColorStop(1, '#c43a10');
  ctx.beginPath(); ctx.ellipse(480, 452, 60, 9, 0, 0, TAU); ctx.fillStyle = mg; ctx.fill();
  ctx.fillStyle = 'rgba(255,240,170,0.8)';
  for (let i = 0; i < 4; i++) {
    const bx = 480 + Math.sin(t * 1.3 + i * 1.7) * 40;
    const by = 452 + Math.cos(t * 1.9 + i * 2.3) * 4;
    ctx.beginPath(); ctx.arc(bx, by, 1.5 + ((t * 2 + i) % 1.5), 0, TAU); ctx.globalAlpha = 0.5; ctx.fill(); ctx.globalAlpha = 1;
  }
}

function drawScene() {
  ctx.drawImage(bg, 0, 0);
  const flick = 0.85 + Math.sin(game.clock * 7) * 0.05 + Math.sin(game.clock * 13.3) * 0.04;
  const rg = ctx.createRadialGradient(480, 470, 20, 480, 470, 340);
  rg.addColorStop(0, `rgba(255,140,40,${0.38 * flick})`);
  rg.addColorStop(0.5, `rgba(200,70,20,${0.14 * flick})`);
  rg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
  drawCrucible();
  drawEmbers();
}

/* ===== PHASE 5 / 4: Draw bridges, stress lines, polariscope + cross-filter  */
function drawSupports(b) {
  if (b.support === 'pillar') {
    const top = b.y + b.h;
    for (const px of [b.x + 2, b.x + b.w - 20]) {
      ctx.fillStyle = '#2b221d'; ctx.fillRect(px, top, 18, H - top);
      ctx.fillStyle = '#3d3029'; ctx.fillRect(px, top, 4, H - top);
      ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2;
      for (let y = top + 20; y < FLOOR_Y; y += 40) {
        ctx.beginPath(); ctx.moveTo(px, y); ctx.lineTo(px + 18, y + 20); ctx.stroke();
      }
    }
  } else {
    for (const rx of [b.x + 10, b.x + b.w - 16]) {
      ctx.fillStyle = '#3a2f28'; ctx.fillRect(rx, 54, 6, b.y - 54);
      ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 1;
      for (let y = 60; y < b.y; y += 10) {
        ctx.beginPath(); ctx.moveTo(rx, y); ctx.lineTo(rx + 6, y + 5); ctx.stroke();
      }
    }
  }
}

function drawBeam(b) {
  if (!b.powered || b.done) return;
  const n = b.node;
  const a = 0.05 + 0.14 * b.closeness;
  const g = ctx.createLinearGradient(0, n.y + n.r, 0, b.y);
  g.addColorStop(0, `rgba(255,200,110,${a * 1.6})`);
  g.addColorStop(1, `rgba(255,160,60,${a * 0.4})`);
  ctx.beginPath();
  ctx.moveTo(n.x - 18, n.y + n.r + 6); ctx.lineTo(n.x + 18, n.y + n.r + 6);
  ctx.lineTo(b.x + b.w - 16, b.y); ctx.lineTo(b.x + 16, b.y);
  ctx.closePath(); ctx.fillStyle = g; ctx.fill();
}

function drawStressLines(b) {
  const lines = 7, pad = 6;
  const gap = (b.h - pad * 2) / (lines - 1);
  const t = game.clock;
  const power = b.done || b.powered;
  const c = b.done ? 1 : (b.powered ? b.closeness : 0);
  const pulse = b.done ? 0.85 + Math.sin(t * 4 + b.seed) * 0.15 : 1;
  const a = power ? (0.14 + 0.86 * c * c) * pulse : 0.05;
  const hue = b.done ? 48 : lerp(22, 188, c);
  const light = b.done ? 72 : lerp(46, 80, c);

  ctx.save();
  rr(b.x + 2, b.y + 2, b.w - 4, b.h - 4, 8); ctx.clip();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.shadowColor = `hsla(${hue},100%,60%,${a})`;
  ctx.shadowBlur = power ? 4 + 16 * c : 0;
  for (let k = 0; k < lines; k++) {
    const base = b.y + pad + k * gap;
    ctx.beginPath();
    for (let x = b.x + 8; x <= b.x + b.w - 8; x += 6) {
      const u = (x - b.x) / b.w;
      const bend = Math.sin(u * Math.PI * (2 + (k % 3)) + b.seed + k * 0.9 + t * (c > 0.2 ? 0.4 : 0.1)) * (2.5 + (k % 2) * 1.5);
      const fan = Math.sin(u * Math.PI) * (k - (lines - 1) / 2) * -1.6;
      const y = base + bend + fan;
      if (x === b.x + 8) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = `hsla(${hue + (k % 3) * 8},100%,${light}%,${a})`;
    ctx.lineWidth = 1.5 + 2.2 * c;
    ctx.stroke();
  }
  ctx.restore();
}

function drawBridge(b) {
  drawSupports(b);
  drawBeam(b);
  // dark polariscope field behind the glass
  rr(b.x, b.y, b.w, b.h, 10);
  ctx.fillStyle = 'rgba(6,8,14,0.62)'; ctx.fill();
  drawStressLines(b);
  // glass body
  const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
  g.addColorStop(0, 'rgba(190,230,255,0.28)');
  g.addColorStop(0.5, 'rgba(120,180,230,0.10)');
  g.addColorStop(1, 'rgba(160,210,255,0.22)');
  rr(b.x, b.y, b.w, b.h, 10); ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = b.done ? 'rgba(255,220,140,0.95)' : 'rgba(190,230,255,0.55)';
  ctx.lineWidth = 2; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(b.x + 14, b.y + 5); ctx.lineTo(b.x + b.w - 14, b.y + 5); ctx.stroke();
  // steel clamps
  ctx.fillStyle = '#3b312b';
  ctx.fillRect(b.x - 6, b.y - 4, 12, b.h + 8);
  ctx.fillRect(b.x + b.w - 6, b.y - 4, 12, b.h + 8);
  drawCrusts(b);
  if (b.done) text('LIT', b.x + b.w / 2, b.y + b.h + 16, { size: 12, bold: true, align: 'center', color: '#ffcf70' });
}

function drawNode(b) {
  const n = b.node, r = n.r;
  const sel = game.selected === b.id;
  const pw = b.powered || b.done;
  ctx.save();
  ctx.translate(n.x, n.y);
  if (b.shock > 0) {   // Phase 15: shake + red flash on thermal shock
    ctx.translate(Math.sin(game.clock * 60) * 4 * b.shock, 0);
    ctx.strokeStyle = `rgba(255,70,40,${b.shock})`; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, 0, r + 12, 0, TAU); ctx.stroke();
  }

  // housing
  ctx.beginPath(); ctx.arc(0, 0, r + 9, 0, TAU);
  ctx.fillStyle = '#241c18'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = sel ? '#ffcf70' : '#5b4a3f'; ctx.stroke();
  ctx.fillStyle = '#8a7565';
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8 + 0.2;
    ctx.beginPath(); ctx.arc(Math.cos(a) * (r + 4.5), Math.sin(a) * (r + 4.5), 1.8, 0, TAU); ctx.fill();
  }

  // lens
  const lg = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
  if (pw) {
    lg.addColorStop(0, `rgba(255,220,140,${0.55 + 0.35 * b.closeness})`);
    lg.addColorStop(1, 'rgba(255,120,30,0.25)');
  } else {
    lg.addColorStop(0, 'rgba(60,70,85,0.9)');
    lg.addColorStop(1, 'rgba(20,24,30,0.95)');
  }
  ctx.beginPath(); ctx.arc(0, 0, r - 2, 0, TAU); ctx.fillStyle = lg; ctx.fill();

  // progress ring
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath(); ctx.arc(0, 0, r + 14, 0, TAU); ctx.stroke();
  if (b.progress > 0) {
    ctx.strokeStyle = b.done ? '#ffcf70' : `hsl(${lerp(190, 50, b.progress)},100%,62%)`;
    ctx.beginPath(); ctx.arc(0, 0, r + 14, -Math.PI / 2, -Math.PI / 2 + TAU * b.progress); ctx.stroke();
  }

  // selection ring
  if (sel && !b.done) {
    ctx.setLineDash([6, 6]); ctx.lineDashOffset = -game.clock * 20;
    ctx.strokeStyle = 'rgba(255,207,112,0.85)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, r + 22, 0, TAU); ctx.stroke();
    ctx.setLineDash([]);
  }

  // cross-filter (rotates)
  ctx.save();
  ctx.rotate(rad(b.angle));
  ctx.lineCap = 'butt';
  ctx.strokeStyle = 'rgba(15,10,10,0.88)'; ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(-(r - 5), 0); ctx.lineTo(r - 5, 0);
  ctx.moveTo(0, -(r - 5)); ctx.lineTo(0, r - 5);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-(r - 5), -2); ctx.lineTo(r - 5, -2);
  ctx.moveTo(-2, -(r - 5)); ctx.lineTo(-2, r - 5);
  ctx.stroke();
  ctx.beginPath(); ctx.arc(r - 5, 0, 5, 0, TAU);
  ctx.fillStyle = sel ? '#ffcf70' : '#b9a38f'; ctx.fill();
  ctx.restore();

  // number badge
  ctx.beginPath(); ctx.arc(-(r + 6), -(r + 6), 11, 0, TAU);
  ctx.fillStyle = '#1a1411'; ctx.fill();
  ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffb347'; ctx.stroke();
  ctx.restore();
  text(String(b.id + 1), n.x - (r + 6), n.y - (r + 6) + 4, { size: 12, bold: true, align: 'center', color: '#ffb347' });

  if (b.shock > 0) text('THERMAL SHOCK!', n.x, n.y + r + 59, { size: 11, bold: true, align: 'center', color: '#ff5040' });
  else if (!pw && b.blocked) text('BLOCKED', n.x, n.y + r + 59, { size: 11, bold: true, align: 'center', color: '#ffb347' });
  else if (!pw && levers.enabled) text('NO POWER', n.x, n.y + r + 59, { size: 11, bold: true, align: 'center', color: '#ff6a50' });
}

/* ===== PHASE 12: Draw water ============================================== */
function drawWater() {
  if (!water.enabled) return;
  const t = game.clock;
  const y = water.y;
  const g = ctx.createLinearGradient(0, y, 0, H);
  g.addColorStop(0, 'rgba(70,160,255,0.55)');
  g.addColorStop(1, 'rgba(10,40,110,0.88)');
  ctx.beginPath(); ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 12) {
    ctx.lineTo(x, y + Math.sin(x * 0.03 + t * 2) * 3 + Math.sin(x * 0.07 - t * 1.3) * 2);
  }
  ctx.lineTo(W, H); ctx.closePath();
  ctx.fillStyle = g; ctx.fill();
  ctx.strokeStyle = 'rgba(190,230,255,0.7)'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 12) {
    const yy = y + Math.sin(x * 0.03 + t * 2) * 3 + Math.sin(x * 0.07 - t * 1.3) * 2;
    if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
  }
  ctx.stroke();

  // dashed preview of where the surface will be after the next tick
  if (levers.enabled && isPlaying()) {
    const warn = water.timer <= levers.warnTime;
    const blink = warn && Math.floor(performance.now() / 200) % 2 === 0;
    ctx.setLineDash([10, 8]);
    ctx.strokeStyle = blink ? 'rgba(255,80,64,0.9)' : `rgba(150,210,255,${warn ? 0.55 : 0.22})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, water.targetY - water.step); ctx.lineTo(W, water.targetY - water.step); ctx.stroke();
    ctx.setLineDash([]);
  }
}

/* ===== PHASE 13: Draw levers + lever HUD ================================= */
function drawLevers() {
  if (!levers.enabled) return;
  for (const l of levers.list) {
    const selected = game.selected === l.bridge;
    // pedestal
    ctx.fillStyle = '#2b221d'; ctx.fillRect(l.x - 8, l.y, 16, H - l.y);
    ctx.fillStyle = '#3d3029'; ctx.fillRect(l.x - 8, l.y, 3, H - l.y);
    // base plate
    ctx.fillStyle = '#4a3d35'; ctx.fillRect(l.x - 22, l.y - 6, 44, 10);
    ctx.fillStyle = '#6a574a'; ctx.fillRect(l.x - 22, l.y - 6, 44, 2);
    // status lamp
    const ok = l.on && !l.submerged;
    ctx.beginPath(); ctx.arc(l.x + 15, l.y - 1, 3, 0, TAU);
    ctx.fillStyle = l.submerged ? '#444' : (ok ? '#6dff8a' : '#ff5040'); ctx.fill();
    // handle (tilts when on)
    ctx.save();
    ctx.globalAlpha = l.submerged ? 0.5 : 1;
    ctx.translate(l.x, l.y - 6);
    ctx.rotate(l.on ? -0.5 : 0.5);
    ctx.fillStyle = l.on ? '#ffb347' : '#7a6a60';
    ctx.fillRect(-4, -(l.h - 6), 8, l.h - 6);
    ctx.beginPath(); ctx.arc(0, -(l.h - 6), 8, 0, TAU);
    ctx.fillStyle = l.submerged ? '#555' : (l.on ? '#ff7a1a' : '#a33'); ctx.fill();
    ctx.restore();
    // number badge
    ctx.beginPath(); ctx.arc(l.x, l.y + 24, 10, 0, TAU);
    ctx.fillStyle = '#1a1411'; ctx.fill();
    ctx.lineWidth = selected ? 2.5 : 1.2;
    ctx.strokeStyle = selected ? '#ffcf70' : '#8a7565'; ctx.stroke();
    text(String(l.id + 1), l.x, l.y + 28, { size: 12, bold: true, align: 'center', color: '#ddd' });
    if (l.submerged) text('SUBMERGED', l.x, l.y - l.h - 12, { size: 11, bold: true, align: 'center', color: '#6cf' });
  }
}

function drawLeverHUD() {
  if (!levers.enabled || !water.enabled) return;
  const t = Math.max(0, water.timer);
  const warn = t <= levers.warnTime && isPlaying();
  const blink = warn && Math.floor(performance.now() / 200) % 2 === 0;
  text(`WATER RISES IN ${t.toFixed(1)}s`, W - 16, 60, {
    size: 15, bold: true, align: 'right',
    color: blink ? '#ff4040' : (warn ? '#ffb347' : '#9ad'),
  });
  const bw = 160, bx = W - 16 - bw, by = 66;
  ctx.fillStyle = '#222'; ctx.fillRect(bx, by, bw, 7);
  ctx.fillStyle = warn ? '#ff4040' : '#4aa3ff';
  ctx.fillRect(bx, by, bw * clamp(t / water.interval, 0, 1), 7);
  if (water.flash > 0) {
    ctx.fillStyle = `rgba(80,160,255,${water.flash * 0.35})`;
    ctx.fillRect(0, 0, W, H);
  }
}

/* ===== PHASE 7: HUD (progress, timer, level) ============================= */
function text(str, x, y, o = {}) {
  ctx.save();
  ctx.font = `${o.bold ? 'bold ' : ''}${o.size || 14}px "Courier New", monospace`;
  ctx.textAlign = o.align || 'left';
  ctx.textBaseline = o.baseline || 'alphabetic';
  ctx.globalAlpha = o.alpha === undefined ? 1 : o.alpha;
  if (o.shadow) { ctx.shadowColor = o.shadow; ctx.shadowBlur = o.blur || 12; }
  ctx.fillStyle = o.color || '#fff';
  ctx.fillText(str, x, y);
  ctx.restore();
}

function drawHUD() {
  const L = game.level;
  ctx.fillStyle = 'rgba(8,4,3,0.80)'; ctx.fillRect(0, 0, W, 38);
  ctx.fillStyle = 'rgba(255,150,60,0.35)'; ctx.fillRect(0, 38, W, 2);

  text(`LEVEL ${game.levelIndex + 1}`, 16, 25, { size: 16, bold: true, color: '#ffb347' });
  text(L.name.toUpperCase(), 104, 25, { size: 14, color: '#e8d6c4' });

  const lit = bridges.filter((b) => b.done).length;
  const prog = bridges.reduce((s, b) => s + (b.done ? 1 : b.progress), 0) / bridges.length;
  text(`LIT ${lit}/${bridges.length}`, 330, 25, { size: 14, bold: true, color: '#ffcf70' });
  ctx.fillStyle = '#2a1f1a'; ctx.fillRect(410, 14, 200, 12);
  ctx.fillStyle = `hsl(${lerp(190, 48, prog)},100%,60%)`; ctx.fillRect(410, 14, 200 * prog, 12);
  ctx.strokeStyle = '#6b5648'; ctx.lineWidth = 1; ctx.strokeRect(410.5, 14.5, 199, 11);

  const sel = bridges[game.selected];
  if (sel) text(`FILTER ${sel.id + 1}: ${Math.round(sel.angle)}\u00B0`, 640, 25, { size: 13, color: '#9fd8ff' });

  const low = game.timeLeft < 10 && isPlaying();
  text(`TIME ${Math.max(0, game.timeLeft).toFixed(1)}`, W - 16, 25, {
    size: 15, bold: true, align: 'right', color: low ? '#ff5040' : '#e8d6c4',
  });
}

function drawTutorial() {
  if (!tut.active || game.state !== 'play') return;
  const [title, body] = TUT_TEXT[tut.step];
  const pw = 540, ph = 56, px = W / 2 - pw / 2, py = 50;
  rr(px, py, pw, ph, 10);
  ctx.fillStyle = 'rgba(10,6,4,0.84)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,90,0.7)'; ctx.lineWidth = 1.5; ctx.stroke();
  text(title, W / 2, py + 22, { size: 13, bold: true, align: 'center', color: '#ffcf70' });
  text(body, W / 2, py + 42, { size: 12, align: 'center', color: '#f0e4d6' });
  if (tut.step === 0 || tut.step === 3) {
    const b = bridges.find((v) => !v.done);
    if (b) {
      const ax = b.node.x, ay = b.node.y - b.node.r - 44 + Math.sin(game.clock * 5) * 5;
      ctx.beginPath(); ctx.moveTo(ax, ay + 14); ctx.lineTo(ax - 10, ay); ctx.lineTo(ax + 10, ay); ctx.closePath();
      ctx.fillStyle = '#ffcf70'; ctx.fill();
    }
  }
}

/* ===== PHASE 8 / 9: Menu, ready, win and lose screens ==================== */
const menuButtons = [
  { x: W / 2 - 220, y: 380, w: 210, h: 60, level: 0, label: 'LEVEL 1', sub: 'Guided Start' },
  { x: W / 2 + 10,  y: 380, w: 210, h: 60, level: 1, label: 'LEVEL 2', sub: 'Quench Hall' },
];

function dim(a) { ctx.fillStyle = `rgba(4,2,2,${a})`; ctx.fillRect(0, 0, W, H); }

function drawMenu() {
  drawScene();
  dim(0.55);
  text('CRUCIBLE', W / 2, 120, { size: 62, bold: true, align: 'center', color: '#ffb347', shadow: '#ff6a1a', blur: 26 });
  text('POLARISCOPE', W / 2, 176, { size: 44, bold: true, align: 'center', color: '#9fd8ff', shadow: '#3fa0ff', blur: 20 });
  text('Rotate the cross-filters. Light the stress lines. Beat the water.', W / 2, 218, { size: 15, align: 'center', color: '#e8d6c4' });

  rr(W / 2 - 330, 240, 660, 118, 12);
  ctx.fillStyle = 'rgba(10,6,4,0.75)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,190,90,0.45)'; ctx.lineWidth = 1.5; ctx.stroke();
  const rows = [
    ['MOUSE', 'click a dial to select  -  drag around it or scroll to rotate'],
    ['KEYS', 'Q / E select  -  A / D rotate (Shift = fine)  -  X chip crust'],
    ['LEVERS', '1-4 or Space or click to pull  -  Level 2 only'],
    ['OTHER', 'P / Esc pause  -  R restart  -  M menu  -  Enter confirm'],
  ];
  rows.forEach((r, i) => {
    text(r[0], W / 2 - 310, 272 + i * 24, { size: 13, bold: true, color: '#ffcf70' });
    text(r[1], W / 2 - 230, 272 + i * 24, { size: 13, color: '#e8d6c4' });
  });

  for (const btn of menuButtons) {
    const hot = input.mouse.x >= btn.x && input.mouse.x <= btn.x + btn.w && input.mouse.y >= btn.y && input.mouse.y <= btn.y + btn.h;
    rr(btn.x, btn.y, btn.w, btn.h, 10);
    ctx.fillStyle = hot ? 'rgba(255,140,40,0.35)' : 'rgba(20,12,8,0.85)'; ctx.fill();
    ctx.strokeStyle = hot ? '#ffcf70' : 'rgba(255,190,90,0.6)'; ctx.lineWidth = 2; ctx.stroke();
    text(btn.label, btn.x + btn.w / 2, btn.y + 26, { size: 18, bold: true, align: 'center', color: '#ffb347' });
    text(btn.sub, btn.x + btn.w / 2, btn.y + 46, { size: 13, align: 'center', color: '#e8d6c4' });
    const best = loadBest(btn.level);
    const locked = !isUnlocked(btn.level);
    text(locked ? 'Clear Level 1 to unlock' : (best ? `BEST ${best.toFixed(1)}s` : 'not cleared yet'),
      btn.x + btn.w / 2, btn.y + btn.h + 18,
      { size: 12, align: 'center', color: locked ? '#ff8a70' : (best ? '#9fffb0' : '#b8a592') });
    if (locked) {                                     // dim the button and draw a padlock
      rr(btn.x, btn.y, btn.w, btn.h, 10);
      ctx.fillStyle = '#0a0604'; ctx.fill();
      ctx.strokeStyle = 'rgba(120,100,90,0.7)'; ctx.lineWidth = 2; ctx.stroke();
      const lx = btn.x + btn.w / 2, ly = btn.y + btn.h / 2 + 4;
      ctx.fillStyle = '#9a8878'; ctx.fillRect(lx - 11, ly - 4, 22, 17);
      ctx.strokeStyle = '#9a8878'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(lx, ly - 4, 7, Math.PI, 0); ctx.stroke();
      ctx.fillStyle = '#2a1f1a'; ctx.beginPath(); ctx.arc(lx, ly + 4, 2.5, 0, TAU); ctx.fill();
      text('LOCKED', lx, btn.y + 20, { size: 13, bold: true, align: 'center', color: '#b8a592' });
    }
  }
  const blink = 0.55 + Math.sin(game.clock * 4) * 0.45;
  text('Press ENTER to start Level 1', W / 2, 490, { size: 16, bold: true, align: 'center', color: '#fff', alpha: blink });
  if (game.lockMsg > 0) {
    text('LEVEL 2 IS LOCKED - clear Level 1 first', W / 2, 520,
      { size: 15, bold: true, align: 'center', color: '#ff5040', alpha: clamp(game.lockMsg * 2, 0, 1), shadow: '#000', blur: 6 });
  }
}

function drawReady() {
  dim(0.6);
  const L = game.level;
  text(`LEVEL ${game.levelIndex + 1}`, W / 2, 190, { size: 22, bold: true, align: 'center', color: '#ffb347' });
  text(L.name.toUpperCase(), W / 2, 240, { size: 48, bold: true, align: 'center', color: '#fff', shadow: '#ff6a1a', blur: 22 });
  text(L.subtitle, W / 2, 274, { size: 16, align: 'center', color: '#9fd8ff' });
  L.tips.forEach((t, i) => text(t, W / 2, 322 + i * 24, { size: 14, align: 'center', color: '#e8d6c4' }));
  text(String(Math.max(1, Math.ceil(game.readyTimer))), W / 2, 440, { size: 70, bold: true, align: 'center', color: '#ffcf70', shadow: '#ff9a30', blur: 24 });
  text('Enter = skip', W / 2, 480, { size: 12, align: 'center', color: '#9a8878' });
}

function drawEnd() {
  dim(0.72);
  const won = game.state === 'win';
  const px = W / 2 - 260, py = 150, pw = 520, ph = 280;
  rr(px, py, pw, ph, 14);
  ctx.fillStyle = 'rgba(18,10,7,0.96)'; ctx.fill();
  ctx.strokeStyle = won ? '#ffcf70' : '#ff5040'; ctx.lineWidth = 2.5; ctx.stroke();
  const lit = bridges.filter((b) => b.done).length;
  const blink = 0.6 + Math.sin(game.clock * 4) * 0.4;

  if (won) {
    const last = game.levelIndex === LEVELS.length - 1;
    text(last ? 'HALL CLEARED!' : 'BRIDGES LIT!', W / 2, py + 66, { size: 42, bold: true, align: 'center', color: '#ffcf70', shadow: '#ff9a30', blur: 22 });
    text(`Level ${game.levelIndex + 1} - ${game.level.name} complete`, W / 2, py + 108, { size: 15, align: 'center', color: '#e8d6c4' });
    text(`Time ${game.timeUsed.toFixed(1)}s   |   Bridges ${lit}/${bridges.length}`, W / 2, py + 138, { size: 15, align: 'center', color: '#9fd8ff' });
    text(game.newBest ? 'NEW BEST TIME!' : `Best ${game.best.toFixed(1)}s`, W / 2, py + 164,
      { size: 13, bold: game.newBest, align: 'center', color: game.newBest ? '#9fffb0' : '#9a8878' });
    text(last ? 'ENTER  -  back to menu' : 'ENTER  -  next level', W / 2, py + 196, { size: 18, bold: true, align: 'center', color: '#fff', alpha: blink });
    text('R replay level   |   M or ESC menu', W / 2, py + 232, { size: 13, align: 'center', color: '#9a8878' });
  } else {
    text('SYSTEM FAILURE', W / 2, py + 66, { size: 42, bold: true, align: 'center', color: '#ff5040', shadow: '#ff2010', blur: 22 });
    text(game.loseReason, W / 2, py + 112, { size: 20, bold: true, align: 'center', color: '#ffb347' });
    text(`Bridges lit ${lit}/${bridges.length}   |   Time ${game.timeUsed.toFixed(1)}s`, W / 2, py + 144, { size: 15, align: 'center', color: '#e8d6c4' });
    text('ENTER or R  -  try again', W / 2, py + 196, { size: 18, bold: true, align: 'center', color: '#fff', alpha: blink });
    text('M or ESC menu', W / 2, py + 232, { size: 13, align: 'center', color: '#9a8878' });
  }
}

/* ===== PHASE 1 / 8: Render + boot ======================================== */
function render() {
  ctx.clearRect(0, 0, W, H);
  if (game.state === 'menu') { drawMenu(); drawTrans(); return; }

  ctx.save();
  applyShake();                       // Phase 17: whole scene shakes, HUD stays steady
  drawScene();
  for (const b of bridges) drawBridge(b);
  for (const b of bridges) drawNode(b);
  drawLevers();
  drawWater();
  drawParticles();
  drawPopups();
  ctx.restore();
  drawHUD();
  drawLeverHUD();
  drawTutorial();
  if (game.state === 'ready') drawReady();
  else if (game.state === 'win' || game.state === 'lose') drawEnd();
  else if (game.state === 'pause') drawPause();
  drawTrans();
}

buildBackground();
initEmbers();
requestAnimationFrame(frame);