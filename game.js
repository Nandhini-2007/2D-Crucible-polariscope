const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const game = {
  state: 'menu',      // menu | playing | win | lose
  level: 1,           // current / selected level number (1-based)
  levelData: null,    // the active entry from LEVELS (set by loadLevel)
  time: 0,            // total running time (used for animation)
  stateTime: 0,       // seconds spent in the current win / lose screen
  introTime: 0,       // seconds since the level started (drives the hazard intro panel)
  width: canvas.width,
  height: canvas.height,
  bridgesDone: 0,
  bridgesTotal: 0,
  complete: false,    // true when every bridge is highlighted
  timeLimit: 90,      // seconds allowed for this level (set by loadLevel)
  timeLeft: 90,       // countdown shown in the HUD
  timeUp: false,      // true when the countdown reaches zero
  lastTickSec: 99,    // last whole second that played the low-time beep
  floodFail: false,   // true when every lever still needed has gone under water
  loseReason: 'time', // 'time' or 'flood' (set when the lose screen opens)
  timerPaused: false, // true while the tutorial is teaching the first bridge
  endDelay: 0,        // short pause before the win / lose screen appears
  stars: 0,           // 1 to 3, set when the level is won
  toast: { text: '', life: 0 }
};

// ---------- Sound helpers ----------
// sound.js provides window.Sound. These wrappers keep the game working even if it is missing.
function snd(name, arg) {
  if (window.Sound) window.Sound.play(name, arg);
}
function sound(fn, a) {
  if (window.Sound && window.Sound[fn]) window.Sound[fn](a);
}

// ---------- Layout (reused by later phases) ----------
const LAYOUT = {
  ceilingY: 36,
  floorY: 490,
  pool: { x: 110, y: 438, w: 740, h: 52 },
  nodeY: 175,          // height of every polariscope
  bridgeY: 348,        // top of every bridge deck
  bridgeH: 26,
  bridgeW: 170         // set per level by loadLevel
};

// ---------- Highlight tuning (overwritten per level by loadLevel) ----------
const CONFIG = {
  zone: 0.93,          // align value needed to count as "in the zone" (~15 deg tolerance)
  holdTime: 1.2,       // seconds to hold the angle to finish a bridge
  drainTime: 2.4       // seconds for progress to fall back to zero when you drift away
};

// ---------- Level data ----------
// Everything that makes a level different lives here.
// nodes:   one polariscope + bridge pair each. x = position, target = best filter angle (degrees)
// hints:   turns on the step-by-step tutorial
// intro:   lines shown for the first seconds of a level (hazard briefing)
// hazards: switches for water, levers and crusts
// water:   interval = seconds between rises, stepH = pixels per rise, maxSteps = highest tide
// levers:  powerTime = seconds a pulled lever keeps its lamp lit
//          drownSteps = for each node, the water step at which its lever goes under
// crusts:  firstDelay = seconds before the first crust, interval = seconds between crusts
//          warn = seconds of warning, life = seconds before a crust hardens,
//          hp = how much filter rotation (radians) cracks it, penalty = seconds lost if it hardens,
//          maxActive = most crusts at once
const LEVELS = [
  {
    id: 1,
    name: 'Guided Start',
    desc: '3 bridges, calm hall, step-by-step hints',
    timeLimit: 90,
    zone: 0.93,
    holdTime: 1.2,
    drainTime: 2.4,
    bridgeW: 170,
    nodes: [
      { x: 300, target: 50 },
      { x: 480, target: 110 },
      { x: 660, target: 20 }
    ],
    hints: true,
    intro: null,
    hazards: { water: false, levers: false, crusts: false },
    water: null,
    levers: null,
    crusts: null
  },
  {
    id: 2,
    name: 'Foundry Floor',
    desc: '5 bridges, rising water, levers and slag crusts',
    timeLimit: 90,
    zone: 0.94,
    holdTime: 1.4,
    drainTime: 2.2,
    bridgeW: 110,
    nodes: [
      { x: 240, target: 35 },
      { x: 360, target: 140 },
      { x: 480, target: 80 },
      { x: 600, target: 160 },
      { x: 720, target: 10 }
    ],
    hints: false,
    intro: [
      'Pull a lever (F, Space or click) to power each lamp.',
      'Rising water drowns a lever every 10 seconds. Watch the red "!".',
      'A slag crust jams a filter: spin it fast to crack it, then re-aim.'
    ],
    hazards: { water: true, levers: true, crusts: true },
    water: { interval: 10, stepH: 12, maxSteps: 7 },
    levers: { powerTime: 10, drownSteps: [5, 3, 6, 4, 7] },
    crusts: { firstDelay: 14, interval: 18, warn: 2.5, life: 8, hp: 3.2, penalty: 3, maxActive: 2 }
  }
];

// ---------- Input ----------
const input = {
  keys: {},          // currently held keys
  pressed: {},       // keys pressed this frame only
  mouse: { x: 0, y: 0, down: false, clicked: false },
  wheel: 0           // wheel delta this frame
};

window.addEventListener('keydown', e => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Tab'].includes(e.code)) {
    e.preventDefault();
  }
  // M mutes and unmutes the sound everywhere
  if (e.code === 'KeyM' && !e.repeat) sound('toggleMute');

  if (!input.keys[e.code]) input.pressed[e.code] = true;
  input.keys[e.code] = true;
});

window.addEventListener('keyup', e => {
  input.keys[e.code] = false;
});

// convert screen mouse position to canvas coordinates (works when canvas is scaled)
function updateMouse(e) {
  const r = canvas.getBoundingClientRect();
  input.mouse.x = (e.clientX - r.left) * (canvas.width / r.width);
  input.mouse.y = (e.clientY - r.top) * (canvas.height / r.height);
}

canvas.addEventListener('mousemove', updateMouse);
canvas.addEventListener('mousedown', e => {
  updateMouse(e);
  input.mouse.down = true;
  input.mouse.clicked = true;
});
window.addEventListener('mouseup', () => { input.mouse.down = false; });

canvas.addEventListener('wheel', e => {
  e.preventDefault();
  input.wheel += Math.sign(e.deltaY);
}, { passive: false });

// call once at the END of every update to clear one-frame flags
function endInputFrame() {
  input.pressed = {};
  input.mouse.clicked = false;
  input.wheel = 0;
}

// helpers
function isHeld(...codes) { return codes.some(c => input.keys[c]); }
function wasPressed(...codes) { return codes.some(c => input.pressed[c]); }

// is the mouse inside a {x, y, w, h} rectangle?
function overRect(r) {
  const m = input.mouse;
  return m.x >= r.x && m.x <= r.x + r.w && m.y >= r.y && m.y <= r.y + r.h;
}

// shortest signed difference between two angles (radians)
function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function lerp(a, b, t) { return a + (b - a) * t; }

// small seeded random generator so each bridge always gets the same stress pattern
function seededRandom(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Pre-rendered brick wall (drawn once for speed) ----------
const wallCanvas = document.createElement('canvas');
wallCanvas.width = game.width;
wallCanvas.height = game.height;

function buildWall() {
  const w = wallCanvas.getContext('2d');

  // base gradient: dark at top, warmer near the pool
  const g = w.createLinearGradient(0, 0, 0, game.height);
  g.addColorStop(0, '#1a110d');
  g.addColorStop(1, '#3b2216');
  w.fillStyle = g;
  w.fillRect(0, 0, game.width, game.height);

  // bricks
  const bw = 64, bh = 28;
  for (let row = 0; row * bh < game.height; row++) {
    const offset = (row % 2) * (bw / 2);
    for (let x = -bw; x < game.width + bw; x += bw) {
      const shade = 20 + Math.floor(Math.random() * 14);
      w.fillStyle = `rgb(${shade + 38}, ${shade + 18}, ${shade + 8})`;
      w.globalAlpha = 0.35;
      w.fillRect(x + offset + 1, row * bh + 1, bw - 2, bh - 2);
    }
  }
  w.globalAlpha = 1;

  // mortar lines
  w.strokeStyle = 'rgba(0,0,0,0.45)';
  w.lineWidth = 2;
  for (let row = 0; row * bh < game.height; row++) {
    w.beginPath();
    w.moveTo(0, row * bh);
    w.lineTo(game.width, row * bh);
    w.stroke();
  }
}
buildWall();

// ---------- Slag bubbles ----------
const bubbles = [];
function spawnBubble() {
  const p = LAYOUT.pool;
  bubbles.push({
    x: p.x + 10 + Math.random() * (p.w - 20),
    y: p.y + p.h - 6,
    r: 2 + Math.random() * 4,
    vy: 14 + Math.random() * 18,
    life: 1
  });
}

function updateBubbles(dt) {
  if (Math.random() < dt * 6) spawnBubble();

  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    b.y -= b.vy * dt;
    b.life -= dt * 0.7;
    if (b.life <= 0 || b.y < LAYOUT.pool.y) bubbles.splice(i, 1);
  }
}

// ---------- Effects: particles, collisions, rings, shake, flash ----------
// One shared particle system. Particles flagged "collide" bounce off the bridge decks,
// splash into the water, sizzle out in the slag pool and settle on the floor.
const MAX_PARTICLES = 700;
const particles = [];
const rings = [];                      // expanding shock rings
const fx = { shake: 0, flashA: 0, flashColor: '255,255,255' };

function clearFx() {
  particles.length = 0;
  rings.length = 0;
  fx.shake = 0;
  fx.flashA = 0;
}

function addShake(a) { fx.shake = Math.max(fx.shake, Math.min(a, 7)); }

function addFlash(color, a) {
  fx.flashColor = color;
  fx.flashA = Math.max(fx.flashA, a);
}

function addParticle(o) {
  if (particles.length >= MAX_PARTICLES) return;
  const p = Object.assign({
    vx: 0, vy: 0, life: 1, size: 2, color: '#ffffff',
    grav: 0, drag: 0, collide: false, bounce: 0.4,
    add: false, round: false, hot: false, bounces: 0
  }, o);
  p.max = p.life;
  p.px = p.x;
  p.py = p.y;
  particles.push(p);
}

function addRing(x, y, color, maxR, life, width) {
  rings.push({ x, y, color, maxR, life, max: life, width: width || 3 });
}

// hot sparks that fall and bounce
function burstSparks(x, y, count) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 30 + Math.random() * 90;
    addParticle({
      x, y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
      life: 0.5 + Math.random() * 0.6,
      size: 2,
      color: Math.random() < 0.5 ? '#ffe9a0' : '#ffb347',
      grav: 260, collide: true, bounce: 0.35, add: true, hot: true
    });
  }
}

// chunky crust pieces; cooled 0 = glowing orange, 1 = cold grey
function spawnDebris(x, y, count, cooled) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 60 + Math.random() * 170;
    let color;
    if (cooled > 0.5) {
      const g = 70 + Math.floor(Math.random() * 50);
      color = `rgb(${g}, ${g - 8}, ${g - 12})`;
    } else {
      color = Math.random() < 0.5 ? '#ff8a1f' : '#c8501a';
    }
    addParticle({
      x, y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90,
      life: 1.6 + Math.random() * 1.2,
      size: 2.5 + Math.random() * 3.5,
      color, grav: 480, collide: true, bounce: 0.4, hot: cooled <= 0.5
    });
  }
}

// glittering motes along a rectangle
function spawnSparkles(x, y, w, h, count, color, strong) {
  for (let i = 0; i < count; i++) {
    addParticle({
      x: x + Math.random() * w,
      y: y + Math.random() * h,
      vx: (Math.random() - 0.5) * 30,
      vy: -(20 + Math.random() * (strong ? 90 : 40)),
      life: 0.5 + Math.random() * 0.6,
      size: 1.5 + Math.random() * 1.8,
      color, add: true, round: true,
      grav: strong ? 160 : 0, collide: !!strong, bounce: 0.3
    });
  }
}

// water droplets thrown up from the surface
function spawnSplash(x, y, count) {
  for (let i = 0; i < count; i++) {
    addParticle({
      x: x + (Math.random() - 0.5) * 12, y,
      vx: (Math.random() - 0.5) * 80,
      vy: -(90 + Math.random() * 150),
      life: 1.4,
      size: 2 + Math.random() * 2,
      color: '#bfe6ff', grav: 430, collide: true, bounce: 0.2, round: true
    });
  }
}

// celebration confetti that lands on the bridges
function spawnConfetti() {
  for (let i = 0; i < 80; i++) {
    addParticle({
      x: Math.random() * game.width,
      y: -10 - Math.random() * 80,
      vx: (Math.random() - 0.5) * 60,
      vy: 40 + Math.random() * 80,
      life: 3.5 + Math.random() * 2,
      size: 3 + Math.random() * 3,
      color: `hsl(${Math.floor(Math.random() * 360)}, 90%, 62%)`,
      grav: 90, drag: 0.4, collide: true, bounce: 0.35
    });
  }
}

// a particle stops moving and fades soon after
function settleParticle(p) {
  p.vy = 0;
  p.vx = 0;
  p.grav = 0;
  p.life = Math.min(p.life, 0.5);
}

// returns false when the collision destroys the particle
function collideParticle(p) {
  // water surface: splash away (hot bits make steam)
  if (water.level > 1 && p.y >= waterSurfaceY()) {
    if (p.hot) {
      addParticle({
        x: p.x, y: waterSurfaceY(),
        vx: (Math.random() - 0.5) * 10, vy: -(15 + Math.random() * 15),
        life: 0.6, size: 3 + Math.random() * 3,
        color: 'rgba(230,240,255,0.5)', round: true
      });
    }
    return false;
  }

  // bridge decks: land on top, bounce and settle
  for (const b of bridges) {
    if (p.x > b.x - 4 && p.x < b.x + b.w + 4 && p.vy > 0 && p.py <= b.y && p.y >= b.y) {
      p.y = b.y - 1;
      p.vy = -p.vy * p.bounce;
      p.vx *= 0.7;
      p.bounces++;
      if (Math.abs(p.vy) < 30 || p.bounces > 3) settleParticle(p);
      return true;
    }
  }

  // slag pool: sizzle out (hot bits throw an ember)
  const pl = LAYOUT.pool;
  if (p.vy > 0 && p.y >= pl.y + 2 && p.x > pl.x && p.x < pl.x + pl.w) {
    if (p.hot) {
      addParticle({
        x: p.x, y: pl.y, vx: (Math.random() - 0.5) * 20, vy: -(30 + Math.random() * 30),
        life: 0.8, size: 1.5, color: '#ffb347', add: true, round: true
      });
    }
    return false;
  }

  // floor (the strips beside the pool): bounce and settle
  if (p.vy > 0 && p.y >= LAYOUT.floorY - 1) {
    p.y = LAYOUT.floorY - 1;
    p.vy = -p.vy * p.bounce;
    p.vx *= 0.6;
    p.bounces++;
    if (Math.abs(p.vy) < 30 || p.bounces > 3) settleParticle(p);
  }
  return true;
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.px = p.x;
    p.py = p.y;
    p.vy += p.grav * dt;
    if (p.drag) p.vx *= Math.max(0, 1 - p.drag * dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;

    if (p.life <= 0 || (p.collide && !collideParticle(p))) particles.splice(i, 1);
  }
}

function updateRings(dt) {
  for (let i = rings.length - 1; i >= 0; i--) {
    rings[i].life -= dt;
    if (rings[i].life <= 0) rings.splice(i, 1);
  }
}

// ambient effects: pool embers, glow motes on lit filters, sparkles while a bridge charges
function updateAmbientFx(dt) {
  // embers drift up from the slag (stop once the water covers the pool)
  if (water.level < LAYOUT.floorY - LAYOUT.pool.y - 2 && Math.random() < dt * 10) {
    const pl = LAYOUT.pool;
    addParticle({
      x: pl.x + Math.random() * pl.w, y: pl.y + 2,
      vx: (Math.random() - 0.5) * 14,
      vy: -(25 + Math.random() * 45),
      life: 1.4 + Math.random() * 1.4,
      size: 1 + Math.random() * 2,
      color: Math.random() < 0.5 ? '#ff9a3c' : '#ffd27a',
      add: true, round: true, drag: 0.2
    });
  }

  if (game.state !== 'playing') return;

  // green motes rise off a filter that sits in its zone
  for (const p of polariscopes) {
    if (p.inZone && Math.random() < dt * 12) {
      addParticle({
        x: p.x + (Math.random() - 0.5) * p.r * 1.4,
        y: p.y + (Math.random() - 0.5) * p.r * 1.4,
        vy: -(18 + Math.random() * 20),
        life: 0.8, size: 1.5 + Math.random() * 1.5,
        color: '#7dff9a', add: true, round: true
      });
    }
  }

  // golden sparkles on a bridge that is charging up
  for (const b of bridges) {
    if (!b.done && b.progress > 0.02 && Math.random() < dt * 14 * b.progress) {
      spawnSparkles(b.x, b.y, b.w, b.h, 1, '#ffd27a', false);
    }
  }
}

function updateFx(dt) {
  fx.shake = Math.max(0, fx.shake - dt * 18);
  fx.flashA = Math.max(0, fx.flashA - dt * 1.6);
  updateParticles(dt);
  updateRings(dt);
  updateAmbientFx(dt);
}

function drawParticles() {
  // normal particles first, then glowing (additive) ones on top
  for (let pass = 0; pass < 2; pass++) {
    ctx.globalCompositeOperation = pass === 0 ? 'source-over' : 'lighter';
    for (const p of particles) {
      if (p.add !== (pass === 1)) continue;
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life / (p.max * 0.5)));
      ctx.fillStyle = p.color;
      if (p.round) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

function drawRings() {
  for (const r of rings) {
    const t = r.life / r.max;                  // 1 -> 0
    const radius = r.maxR * (1 - t * t);
    ctx.strokeStyle = `rgba(${r.color}, ${t})`;
    ctx.lineWidth = r.width * t + 0.5;
    ctx.beginPath();
    ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// full-screen flash and the red pulse when time is almost out
function drawScreenFx() {
  if (fx.flashA > 0.005) {
    ctx.fillStyle = `rgba(${fx.flashColor}, ${Math.min(0.3, fx.flashA)})`;
    ctx.fillRect(0, 0, game.width, game.height);
  }

  const dangerTime = game.state === 'playing' && !game.complete && !game.timerPaused && game.timeLeft < 15;
  if (dangerTime) {
    const a = 0.10 + 0.08 * Math.sin(game.time * 8);
    const g = ctx.createRadialGradient(game.width / 2, game.height / 2, game.height * 0.4,
                                       game.width / 2, game.height / 2, game.width * 0.62);
    g.addColorStop(0, 'rgba(255, 40, 20, 0)');
    g.addColorStop(1, `rgba(255, 40, 20, ${a * 2.2})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, game.width, game.height);
  }
}

// effect bundle for a freshly highlighted bridge
function bridgeFx(b) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  snd('bridge');
  addRing(cx, cy, '125, 255, 154', b.w * 0.7, 0.6, 4);
  addRing(cx, cy, '255, 255, 255', b.w * 0.45, 0.4, 2);
  spawnSparkles(b.x, b.y, b.w, b.h, 28, '#9dffb4', true);
  addShake(2.5);
  addFlash('160, 255, 190', 0.12);
}

// ---------- Polariscopes (cross-filter mechanisms) ----------
const FILTER_RADIUS = 38;
const FILTER_SPEED = 2.4;          // radians per second (keyboard)

const polariscopes = [];

function makePolariscope(x, y, targetDeg) {
  return {
    id: polariscopes.length + 1,
    x, y,
    r: FILTER_RADIUS,
    angle: 0,                       // current filter rotation (radians)
    target: targetDeg * Math.PI / 180,
    align: 0,                       // 0 = useless angle, 1 = perfect angle
    powered: true,                  // false when the lamp has no power (levers, Level 2)
    crusted: false,                 // true while a slag crust is jamming this filter
    inZone: false,                  // true while align is above CONFIG.zone, lit and not crusted
    wasInZone: false,               // used to play a chime the moment the zone is reached
    lastTick: 0,                    // angle of the last rotation click sound
    dragging: false,
    dragStartAngle: 0,
    dragStartFilter: 0
  };
}

let selected = 0;                   // index of the active polariscope

// build the polariscopes of the active level from its data
function setupPolariscopes() {
  polariscopes.length = 0;
  for (const node of game.levelData.nodes) {
    polariscopes.push(makePolariscope(node.x, LAYOUT.nodeY, node.target));
  }
  selected = 0;
}

// how close the filter is to its best angle: 1 = perfect, 0 = worst
function computeAlign(p) {
  const diff = angleDiff(p.angle, p.target);
  const c = Math.cos(diff);            // period is 180 deg for polarizers
  return c * c;
}

function polariscopeUnderMouse() {
  for (let i = 0; i < polariscopes.length; i++) {
    const p = polariscopes[i];
    if (Math.hypot(input.mouse.x - p.x, input.mouse.y - p.y) <= p.r + 10) return i;
  }
  return -1;
}

function updatePolariscopes(dt) {
  const n = polariscopes.length;

  // select with number keys (1 to 9) or Tab / Q / E
  for (let i = 0; i < Math.min(n, 9); i++) {
    if (wasPressed('Digit' + (i + 1))) selected = i;
  }
  if (wasPressed('Tab', 'KeyE')) selected = (selected + 1) % n;
  if (wasPressed('KeyQ')) selected = (selected - 1 + n) % n;

  const hover = polariscopeUnderMouse();

  // click a filter: select it and start dragging
  if (input.mouse.clicked && hover >= 0) {
    selected = hover;
    const p = polariscopes[hover];
    p.dragging = true;
    p.dragStartAngle = Math.atan2(input.mouse.y - p.y, input.mouse.x - p.x);
    p.dragStartFilter = p.angle;
  }

  for (let i = 0; i < n; i++) {
    const p = polariscopes[i];

    if (!input.mouse.down) p.dragging = false;

    if (p.dragging) {
      const current = Math.atan2(input.mouse.y - p.y, input.mouse.x - p.x);
      p.angle = p.dragStartFilter + angleDiff(current, p.dragStartAngle);
    }

    // keyboard affects the selected filter
    if (i === selected) {
      if (isHeld('KeyA', 'ArrowLeft')) p.angle -= FILTER_SPEED * dt;
      if (isHeld('KeyD', 'ArrowRight')) p.angle += FILTER_SPEED * dt;
    }
  }

  // wheel: hovered filter first, otherwise the selected one
  if (input.wheel !== 0) {
    const t = hover >= 0 ? hover : selected;
    polariscopes[t].angle += input.wheel * 0.12;
    if (hover >= 0) selected = hover;
  }

  // keep angles small and compute alignment
  for (const p of polariscopes) {
    p.angle = ((p.angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    p.align = computeAlign(p);
    p.inZone = p.powered && !p.crusted && p.align >= CONFIG.zone;

    // a soft click every few degrees of rotation; the pitch rises as the angle improves
    if (Math.abs(angleDiff(p.angle, p.lastTick)) > 0.17) {
      if (game.state === 'playing') snd('tick', p.align);
      p.lastTick = p.angle;
    }
  }
}

function drawPolariscope(p, index) {
  const isSel = index === selected;
  const hover = game.state === 'playing' && polariscopeUnderMouse() === index;
  const lit = p.powered && !p.crusted;            // lamp actually shining on the bridge

  // support chains from the ceiling
  ctx.strokeStyle = '#4a3a30';
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(p.x, LAYOUT.ceilingY);
  ctx.lineTo(p.x, p.y - 62);
  ctx.stroke();
  ctx.setLineDash([]);

  // light beam (brighter when well aligned, almost dark with no power or a crust)
  const beamBottom = LAYOUT.bridgeY - 3;
  const beamHalf = LAYOUT.bridgeW * 0.45;
  const bright = lit ? 0.06 + p.align * 0.30 : 0.012;
  const bg = ctx.createLinearGradient(0, p.y, 0, beamBottom);
  bg.addColorStop(0, `rgba(255, 244, 210, ${bright + (lit ? 0.1 : 0.01)})`);
  bg.addColorStop(1, `rgba(255, 244, 210, ${bright * 0.4})`);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(p.x - 24, p.y + 22);
  ctx.lineTo(p.x + 24, p.y + 22);
  ctx.lineTo(p.x + beamHalf, beamBottom);
  ctx.lineTo(p.x - beamHalf, beamBottom);
  ctx.closePath();
  ctx.fill();

  // lamp housing
  ctx.fillStyle = '#2a1d16';
  ctx.fillRect(p.x - 34, p.y - 62, 68, 26);
  ctx.fillStyle = '#4a3326';
  ctx.fillRect(p.x - 34, p.y - 62, 68, 4);
  ctx.fillStyle = lit ? `rgba(255, 230, 160, ${0.6 + p.align * 0.4})` : 'rgba(90, 70, 60, 0.8)';
  ctx.fillRect(p.x - 22, p.y - 40, 44, 5);

  // fixed polarizer plate (does not rotate)
  ctx.fillStyle = '#6b5a4c';
  ctx.fillRect(p.x - 30, p.y - 32, 60, 6);

  // soft green glow behind the ring while the filter sits in its zone
  if (p.inZone) {
    const pulse = 0.5 + 0.5 * Math.sin(game.time * 6);
    const glow = ctx.createRadialGradient(p.x, p.y, p.r, p.x, p.y, p.r + 30);
    glow.addColorStop(0, `rgba(125, 255, 154, ${0.28 + pulse * 0.15})`);
    glow.addColorStop(1, 'rgba(125, 255, 154, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 30, 0, Math.PI * 2);
    ctx.fill();
  }

  // outer ring of the cross-filter (turns green inside the zone)
  ctx.fillStyle = '#3a2a20';
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.r + 8, 0, Math.PI * 2);
  ctx.fill();
  if (p.inZone) ctx.strokeStyle = '#7dff9a';
  else ctx.strokeStyle = isSel ? '#ffd27a' : (hover ? '#ffb066' : '#7a5a42');
  ctx.lineWidth = isSel ? 4 : 3;
  ctx.stroke();

  // glass disc with polarization lines (rotates with the filter)
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.arc(0, 0, p.r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = `rgba(150, 200, 255, ${0.18 + (lit ? p.align * 0.25 : 0)})`;
  ctx.fillRect(-p.r, -p.r, p.r * 2, p.r * 2);

  ctx.rotate(p.angle);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.5;
  for (let y = -p.r; y <= p.r; y += 7) {
    ctx.beginPath();
    ctx.moveTo(-p.r, y);
    ctx.lineTo(p.r, y);
    ctx.stroke();
  }
  ctx.restore();

  // handle knobs so the rotation is easy to see
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.angle);
  ctx.fillStyle = isSel ? '#ffd27a' : '#c98a4b';
  ctx.beginPath();
  ctx.arc(p.r + 4, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(-p.r - 4, 0, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // label and alignment meter (white tick marks the zone threshold)
  const deg = (p.angle * 180 / Math.PI) % 180;
  ctx.textAlign = 'center';
  ctx.font = '13px monospace';
  ctx.fillStyle = isSel ? '#ffd27a' : '#c9a07a';
  ctx.fillText('#' + p.id + '  ' + deg.toFixed(0) + '\u00B0', p.x, p.y + p.r + 28);

  const mw = 70;
  const mx = p.x - mw / 2;
  const my = p.y + p.r + 35;
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(mx, my, mw, 6);
  if (!lit) ctx.fillStyle = '#6a5a50';
  else ctx.fillStyle = p.inZone ? '#7dff9a' : '#ff9a3c';
  ctx.fillRect(mx, my, mw * p.align, 6);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(mx + mw * CONFIG.zone - 1, my - 2, 2, 10);

  // warning when the lamp has no power
  if (!p.powered) {
    ctx.font = 'bold 11px monospace';
    ctx.fillStyle = '#ff6a5a';
    ctx.fillText('NO POWER', p.x, my + 20);
  }
  ctx.textAlign = 'left';
}

function drawPolariscopes() {
  for (let i = 0; i < polariscopes.length; i++) drawPolariscope(polariscopes[i], i);
}

// ---------- Transparent bridges + stress lines ----------
const bridges = [];

function buildStressLines(w, h, seed) {
  const rnd = seededRandom(seed);
  const lines = [];

  // long lines running along the span, bending toward the middle
  const count = 7;
  for (let k = 0; k < count; k++) {
    const baseY = 4 + k * (h - 8) / (count - 1);
    const amp = 1.5 + rnd() * 2.5;
    const freq = 0.03 + rnd() * 0.04;
    const phase = rnd() * Math.PI * 2;
    const side = (k - (count - 1) / 2) / ((count - 1) / 2);   // -1 .. 1
    const pts = [];
    for (let x = 0; x <= w; x += 6) {
      const bump = Math.exp(-Math.pow((x - w / 2) / (w * 0.2), 2)) * 5 * side;
      let y = baseY + Math.sin(x * freq + phase) * amp + bump;
      y = Math.max(2, Math.min(h - 2, y));
      pts.push({ x, y });
    }
    lines.push(pts);
  }

  // short diagonal lines in both corners where bridges crack first
  for (const end of [0, 1]) {
    for (let j = 0; j < 2; j++) {
      const pts = [];
      const off = j * 9;
      for (let t = 0; t <= 1.001; t += 0.1) {
        const dx = 6 + off + t * 30;
        const x = end === 0 ? dx : w - dx;
        const y = (h - 3) - t * (h - 6) + Math.sin(t * Math.PI) * 3;
        pts.push({ x, y });
      }
      lines.push(pts);
    }
  }
  return lines;
}

function makeBridge(sourceIndex, seed) {
  const src = polariscopes[sourceIndex];
  const w = LAYOUT.bridgeW;
  const h = LAYOUT.bridgeH;
  return {
    id: sourceIndex + 1,
    source: sourceIndex,
    x: src.x - w / 2,
    y: LAYOUT.bridgeY,
    w, h,
    lines: buildStressLines(w, h, seed),
    reveal: 0,         // how visible the lines look (0..1)
    progress: 0,       // hold progress toward highlighting (0..1)
    done: false,       // true once fully highlighted (stays highlighted)
    flash: 0           // short white flash when a bridge completes
  };
}

function setupBridges() {
  bridges.length = 0;
  for (let i = 0; i < polariscopes.length; i++) {
    bridges.push(makeBridge(i, 1000 + i * 77));
  }
  game.bridgesTotal = bridges.length;
  game.bridgesDone = 0;
  game.complete = false;
}

// ---------- Highlight logic ----------
// Hold the filter inside the zone to fill progress. Drift out and progress
// drains. When progress reaches 1 the bridge is permanently highlighted.
function updateBridges(dt) {
  let done = 0;

  for (const b of bridges) {
    const p = polariscopes[b.source];

    if (!b.done) {
      if (p.inZone) b.progress += dt / CONFIG.holdTime;
      else b.progress -= dt / CONFIG.drainTime;
      b.progress = Math.max(0, Math.min(1, b.progress));

      if (b.progress >= 1) {
        b.done = true;
        b.flash = 1;
        bridgeFx(b);
        showToast('Bridge ' + b.id + ' highlighted!');
      }
    }

    // visual reveal: follows the angle, boosted by progress, locked on when done
    const lit = p.powered && !p.crusted;
    const base = lit ? p.align * 0.75 : p.align * 0.15;
    const target = b.done ? 1 : Math.min(1, base + b.progress * 0.25);
    b.reveal += (target - b.reveal) * Math.min(1, dt * 6);

    b.flash = Math.max(0, b.flash - dt * 2.5);
    if (b.done) done++;
  }

  game.bridgesDone = done;
  game.complete = done === bridges.length && bridges.length > 0;
}

function drawBridge(b) {
  const poolTop = LAYOUT.pool.y - 8;     // top of the stone basin

  // steel supports under both ends
  ctx.fillStyle = '#2d2019';
  ctx.fillRect(b.x + 4, b.y + b.h, 14, poolTop - (b.y + b.h));
  ctx.fillRect(b.x + b.w - 18, b.y + b.h, 14, poolTop - (b.y + b.h));
  ctx.fillStyle = 'rgba(255,140,50,0.15)';
  ctx.fillRect(b.x + 14, b.y + b.h, 4, poolTop - (b.y + b.h));
  ctx.fillRect(b.x + b.w - 8, b.y + b.h, 4, poolTop - (b.y + b.h));

  // transparent glass deck
  const g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
  g.addColorStop(0, 'rgba(190, 225, 255, 0.40)');
  g.addColorStop(0.5, 'rgba(150, 200, 240, 0.22)');
  g.addColorStop(1, 'rgba(120, 170, 220, 0.34)');
  ctx.fillStyle = g;
  ctx.fillRect(b.x, b.y, b.w, b.h);

  // light from the polariscope warms the glass
  ctx.fillStyle = `rgba(255, 240, 200, ${b.reveal * 0.18})`;
  ctx.fillRect(b.x, b.y, b.w, b.h);

  // stress lines (clipped to the deck)
  ctx.save();
  ctx.beginPath();
  ctx.rect(b.x, b.y, b.w, b.h);
  ctx.clip();
  ctx.translate(b.x, b.y);

  // photoelastic colour bands that slowly drift
  const hue = (game.time * 40 + b.id * 60) % 360;
  const lg = ctx.createLinearGradient(0, 0, b.w, 0);
  lg.addColorStop(0, `hsl(${hue}, 100%, 62%)`);
  lg.addColorStop(0.33, `hsl(${(hue + 80) % 360}, 100%, 62%)`);
  lg.addColorStop(0.66, `hsl(${(hue + 160) % 360}, 100%, 62%)`);
  lg.addColorStop(1, `hsl(${(hue + 240) % 360}, 100%, 62%)`);
  ctx.strokeStyle = lg;
  ctx.lineWidth = b.done ? 2.2 : 1.6;
  ctx.lineJoin = 'round';

  // faint ghost lines are always there, bright lines depend on reveal
  ctx.globalAlpha = 0.05 + b.reveal * b.reveal * 0.9;
  for (const pts of b.lines) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // completion flash
  if (b.flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${b.flash * 0.6})`;
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }

  // glass edges and highlight (green when done)
  ctx.strokeStyle = b.done ? '#7dff9a' : 'rgba(220, 240, 255, 0.55)';
  ctx.lineWidth = b.done ? 3 : 2;
  ctx.strokeRect(b.x, b.y, b.w, b.h);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(b.x + 3, b.y + 2, b.w - 6, 2);

  // end caps with rivets
  ctx.fillStyle = '#4a3326';
  ctx.fillRect(b.x - 4, b.y - 2, 8, b.h + 4);
  ctx.fillRect(b.x + b.w - 4, b.y - 2, 8, b.h + 4);
  ctx.fillStyle = '#b98a5a';
  for (const cx of [b.x, b.x + b.w]) {
    ctx.beginPath();
    ctx.arc(cx, b.y + 5, 1.6, 0, Math.PI * 2);
    ctx.arc(cx, b.y + b.h - 5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // short status text above the deck (fits narrow bridges)
  const p = polariscopes[b.source];
  let label, color;
  if (b.done) { label = '#' + b.id + ' DONE'; color = '#7dff9a'; }
  else if (p.inZone) { label = '#' + b.id + ' HOLD...'; color = '#ffd27a'; }
  else if (p.crusted) { label = '#' + b.id + ' CRUSTED'; color = '#ff9a3c'; }
  else if (!p.powered) { label = '#' + b.id + ' no power'; color = '#ff6a5a'; }
  else { label = '#' + b.id + ' find angle'; color = '#c9a07a'; }

  ctx.fillStyle = color;
  ctx.font = '12px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, b.x + b.w / 2, b.y - 8);

  // hold-progress bar just under the deck
  const bw = Math.min(110, b.w - 20);
  const bx = b.x + b.w / 2 - bw / 2;
  const by = b.y + b.h + 5;
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(bx, by, bw, 6);
  ctx.fillStyle = b.done ? '#7dff9a' : '#ffd27a';
  ctx.fillRect(bx, by, bw * b.progress, 6);
  ctx.textAlign = 'left';
}

function drawBridges() {
  for (const b of bridges) drawBridge(b);
}

// ---------- Rising water ----------
// The water climbs one step every few seconds (level data sets the timing).
// "level" is the current height in pixels and eases toward "target".
const water = {
  enabled: false,
  interval: 10,        // seconds between rises
  stepH: 12,           // pixels gained per rise
  maxSteps: 7,
  step: 0,             // how many rises have happened
  timer: 10,           // seconds until the next rise
  level: 0,            // current water height in pixels (eased)
  target: 0,           // height the water is rising toward
  beepSec: 99          // last countdown second that played a warning beep
};

const steam = [];      // little white puffs where water meets hot slag

function resetWater() {
  const L = game.levelData;
  water.enabled = !!(L.hazards && L.hazards.water && L.water);
  water.interval = water.enabled ? L.water.interval : 10;
  water.stepH = water.enabled ? L.water.stepH : 12;
  water.maxSteps = water.enabled ? L.water.maxSteps : 0;
  water.step = 0;
  water.timer = water.interval;
  water.level = 0;
  water.target = 0;
  water.beepSec = 99;
  steam.length = 0;
}

// y position of the water surface (smaller y = higher up the screen)
function waterSurfaceY() {
  return LAYOUT.floorY - water.level;
}

// how high the tide is, 0 to 1 (drives the water ambience and the music tension)
function waterFraction() {
  if (!water.enabled || water.maxSteps === 0) return 0;
  return Math.min(1, water.level / (water.maxSteps * water.stepH));
}

function updateWater(dt) {
  if (!water.enabled) return;

  // the tide only moves while the countdown is running
  if (!game.timerPaused && !game.complete && !game.timeUp) {
    if (water.step < water.maxSteps) {
      water.timer -= dt;

      // beep once a second during the last three seconds
      const sec = Math.ceil(water.timer);
      if (sec >= 1 && sec <= 3 && sec !== water.beepSec) {
        snd('warnBeep');
        water.beepSec = sec;
      }

      if (water.timer <= 0) {
        water.step++;
        water.target = water.step * water.stepH;
        water.timer += water.interval;
        water.beepSec = 99;
        showToast('The water is rising!');
        snd('rise');

        // surge: rumble, flash and droplets thrown up along the new surface
        addShake(3.5);
        addFlash('120, 180, 255', 0.08);
        const newSurface = LAYOUT.floorY - water.target;
        for (let i = 0; i < 12; i++) {
          spawnSplash(70 + Math.random() * 820, newSurface, 2);
        }
      }
    }
  }

  // ease toward the target height
  water.level += (water.target - water.level) * Math.min(1, dt * 3);

  // steam where the water has covered the hot slag
  if (water.level > LAYOUT.floorY - LAYOUT.pool.y + 2 && Math.random() < dt * 14) {
    const p = LAYOUT.pool;
    steam.push({
      x: p.x + Math.random() * p.w,
      y: waterSurfaceY(),
      r: 4 + Math.random() * 6,
      vy: 20 + Math.random() * 20,
      life: 1
    });
  }
}

function updateSteam(dt) {
  for (let i = steam.length - 1; i >= 0; i--) {
    const s = steam[i];
    s.y -= s.vy * dt;
    s.r += dt * 6;
    s.life -= dt * 0.8;
    if (s.life <= 0) steam.splice(i, 1);
  }
}

function drawWater() {
  if (water.level < 0.5) return;

  const W = game.width;
  const top = waterSurfaceY();
  const bottom = LAYOUT.floorY;

  // water body
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, 'rgba(70, 150, 220, 0.50)');
  g.addColorStop(1, 'rgba(20, 60, 130, 0.75)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, bottom);
  for (let x = 0; x <= W; x += 8) {
    const wave = Math.sin(x * 0.03 + game.time * 2) * 2.5 +
                 Math.sin(x * 0.07 - game.time * 1.5) * 1.5;
    ctx.lineTo(x, top + wave);
  }
  ctx.lineTo(W, bottom);
  ctx.closePath();
  ctx.fill();

  // bright surface line
  ctx.strokeStyle = 'rgba(190, 235, 255, 0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 8) {
    const wave = Math.sin(x * 0.03 + game.time * 2) * 2.5 +
                 Math.sin(x * 0.07 - game.time * 1.5) * 1.5;
    if (x === 0) ctx.moveTo(x, top + wave);
    else ctx.lineTo(x, top + wave);
  }
  ctx.stroke();

  // steam puffs
  for (const s of steam) {
    ctx.globalAlpha = Math.max(0, s.life) * 0.35;
    ctx.fillStyle = '#e8f4ff';
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// vertical tide gauge on the right-hand pillar
function drawWaterGauge() {
  if (!water.enabled) return;

  const gx = 932, gy = 78, gw = 16, gh = 200;
  const warn = water.step < water.maxSteps && water.timer <= 3 && !game.timerPaused;
  const blink = Math.floor(game.time * 5) % 2 === 0;

  ctx.textAlign = 'center';
  ctx.font = 'bold 11px monospace';
  ctx.fillStyle = warn && blink ? '#ff6a5a' : '#9fd6ff';
  ctx.fillText('WATER', gx + gw / 2, gy - 8);

  // gauge frame and fill
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(gx, gy, gw, gh);
  const frac = water.maxSteps ? water.level / (water.maxSteps * water.stepH) : 0;
  ctx.fillStyle = '#4aa0ec';
  ctx.fillRect(gx, gy + gh * (1 - frac), gw, gh * frac);

  // one tick per step
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  for (let i = 1; i < water.maxSteps; i++) {
    ctx.fillRect(gx, gy + gh * (1 - i / water.maxSteps) - 1, gw, 2);
  }
  ctx.strokeStyle = warn && blink ? '#ff6a5a' : '#7a5a42';
  ctx.lineWidth = 2;
  ctx.strokeRect(gx, gy, gw, gh);

  // countdown to the next rise
  ctx.font = '11px monospace';
  ctx.fillStyle = warn && blink ? '#ff6a5a' : '#c9e8ff';
  if (water.step >= water.maxSteps) ctx.fillText('MAX', gx + gw / 2, gy + gh + 16);
  else ctx.fillText('+' + Math.ceil(water.timer) + 's', gx + gw / 2, gy + gh + 16);
  ctx.textAlign = 'left';
}

// ---------- Control levers ----------
// Every lamp needs power. Pulling a lever (click it, or press F / Space for the
// selected filter) lights the lamp for powerTime seconds. The levers stand on posts
// of different heights, so the rising water drowns them one after another.
// A drowned lever cannot be pulled any more: finish its bridge before the lamp dies.
const leverCfg = { enabled: false, powerTime: 9 };
const levers = [];

function setupLevers() {
  const L = game.levelData;
  levers.length = 0;
  leverCfg.enabled = !!(L.hazards && L.hazards.levers && L.levers);
  if (!leverCfg.enabled) return;

  leverCfg.powerTime = L.levers.powerTime;
  const stepH = L.water ? L.water.stepH : 12;

  for (let i = 0; i < L.nodes.length; i++) {
    const s = L.levers.drownSteps[i];
    // head sits just below the water surface reached at step s, so it goes under exactly then
    const y = LAYOUT.floorY - stepH * s + 4;
    const x = L.nodes[i].x;
    levers.push({
      node: i,
      x, y,
      power: 0,                 // 1 = just pulled, drains to 0
      handle: 0,                // smoothed handle position (follows power)
      submerged: false,
      hit: { x: x - 22, y: y - 14, w: 56, h: 28 }
    });
  }
}

function pullLever(i) {
  const L = levers[i];
  if (!L) return;
  if (bridges[i].done) { showToast('Bridge #' + (i + 1) + ' is already done'); snd('denied'); return; }
  if (L.submerged) { showToast('Lever #' + (i + 1) + ' is underwater!'); snd('denied'); return; }
  L.power = 1;

  // little spark burst and ring at the handle
  snd('pull');
  addRing(L.x + 10, L.y - 6, '125, 255, 154', 26, 0.35, 2);
  burstSparks(L.x + 10, L.y - 6, 7);
}

// is the next water rise going to drown this lever?
function leverIsNextToDrown(L) {
  if (!water.enabled || water.step >= water.maxSteps) return false;
  const nextSurface = LAYOUT.floorY - (water.step + 1) * water.stepH;
  return nextSurface <= L.y;
}

function updateLevers(dt) {
  if (!leverCfg.enabled) return;

  const running = !game.complete && !game.timeUp && !game.timerPaused;

  // pull the selected lever with F or Space
  if (wasPressed('KeyF', 'Space')) pullLever(selected);

  // or click a lever directly (this also selects its filter)
  for (let i = 0; i < levers.length; i++) {
    if (input.mouse.clicked && overRect(levers[i].hit)) {
      selected = i;
      pullLever(i);
    }
  }

  for (let i = 0; i < levers.length; i++) {
    const L = levers[i];

    // water reaches the lever head
    const under = waterSurfaceY() <= L.y;
    if (under && !L.submerged) {
      L.submerged = true;
      snd('drown');
      burstSparks(L.x, L.y, 16);
      spawnSplash(L.x, waterSurfaceY(), 8);
      addRing(L.x, L.y, '160, 220, 255', 40, 0.5, 2);
      addShake(2);
      if (!bridges[i].done) showToast('Lever #' + (i + 1) + ' is underwater!');
    }

    // power slowly drains while the clock runs
    if (running) L.power = Math.max(0, L.power - dt / leverCfg.powerTime);

    // handle follows the power level
    L.handle += (L.power - L.handle) * Math.min(1, dt * 10);

    // a shorted lever that still has charge crackles
    if (L.submerged && L.power > 0 && Math.random() < dt * 8) burstSparks(L.x, L.y - 6, 2);

    // lamp is lit while there is power (a finished bridge no longer needs one)
    const p = polariscopes[i];
    p.powered = bridges[i].done || L.power > 0;
    p.inZone = p.powered && !p.crusted && p.align >= CONFIG.zone;
  }

  // lose early when every bridge still unfinished has a dead, drowned lever
  if (!game.complete && !game.timeUp) {
    let pending = 0;
    let doomed = 0;
    for (let i = 0; i < bridges.length; i++) {
      if (bridges[i].done) continue;
      pending++;
      if (levers[i].submerged && levers[i].power <= 0) doomed++;
    }
    if (pending > 0 && doomed === pending) game.floodFail = true;
  }
}

function drawLevers() {
  if (!leverCfg.enabled) return;

  for (let i = 0; i < levers.length; i++) {
    const L = levers[i];
    const done = bridges[i].done;
    const nextDrown = !L.submerged && !done && leverIsNextToDrown(L);
    const urgent = nextDrown && water.timer <= 3 && !game.timerPaused;
    const blink = Math.floor(game.time * 6) % 2 === 0;
    const needsPull = i === selected && !done && !L.submerged && L.power <= 0;

    // post and base plate
    ctx.fillStyle = '#3a2c24';
    ctx.fillRect(L.x - 3, L.y + 10, 6, LAYOUT.floorY - 4 - (L.y + 10));
    ctx.fillStyle = '#4a3326';
    ctx.fillRect(L.x - 12, LAYOUT.floorY - 8, 24, 6);

    // control box
    ctx.fillStyle = '#2a1d16';
    ctx.fillRect(L.x - 17, L.y - 10, 34, 20);
    let border = '#7a5a42';
    if (done) border = '#4aa86a';
    else if (urgent && blink) border = '#ff4a3a';
    else if (needsPull && blink) border = '#ffd27a';
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.strokeRect(L.x - 17, L.y - 10, 34, 20);

    // number tag
    ctx.fillStyle = done ? '#7dff9a' : '#c9a07a';
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(done ? 'OK' : '#' + (i + 1), L.x - 14, L.y + 1);

    // power bar
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(L.x - 14, L.y + 4, 28, 4);
    ctx.fillStyle = L.power > 0.3 ? '#7dff9a' : '#ffb347';
    ctx.fillRect(L.x - 14, L.y + 4, 28 * L.power, 4);

    // handle swings from down-right (off) to up-right (on)
    const ang = 0.6 - 1.2 * L.handle;
    const px = L.x + 5, py = L.y - 2;
    const ex = px + Math.cos(ang) * 16;
    const ey = py + Math.sin(ang) * 16;
    ctx.strokeStyle = '#b9a58f';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.fillStyle = L.submerged ? '#7a6a60' : (L.power > 0 ? '#7dff9a' : '#ff6a5a');
    ctx.beginPath();
    ctx.arc(ex, ey, 4, 0, Math.PI * 2);
    ctx.fill();

    // red "!" above the lever that the next rise will drown
    if (nextDrown) {
      ctx.fillStyle = urgent && blink ? '#ff4a3a' : '#ff9a7a';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('!', L.x, L.y - 16);
      ctx.textAlign = 'left';
    }
  }
}

// ---------- Cooling slag crusts ----------
// A crust forms on a filter: first a short warning while a molten glob falls from the
// ceiling, then it lands and jams the filter. While jammed, that bridge cannot progress
// and the filter is knocked to a new angle (forced repositioning). Spinning the filter
// fast wears the crust down and cracks it. If it is left alone it hardens and costs time.
// Cracking it knocks the filter again, so the player has to re-aim.
const crustCfg = { enabled: false, timer: 14, firstDelay: 14, interval: 18, warn: 2.5, life: 8, hp: 3.2, penalty: 3, maxActive: 2 };
const crusts = [];
const GLOB_FALL = 0.8;                       // seconds the molten glob takes to fall

function setupCrusts() {
  const L = game.levelData;
  crusts.length = 0;
  crustCfg.enabled = !!(L.hazards && L.hazards.crusts && L.crusts);
  if (!crustCfg.enabled) return;
  Object.assign(crustCfg, L.crusts);
  crustCfg.timer = L.crusts.firstDelay;
}

// knock a filter to a new angle and drop any mouse drag on it
function kickFilter(p, minRad, maxRad) {
  const sign = Math.random() < 0.5 ? -1 : 1;
  p.angle = (p.angle + sign * (minRad + Math.random() * (maxRad - minRad)) + Math.PI * 4) % (Math.PI * 2);
  p.dragging = false;
  p.lastTick = p.angle;                      // no rotation clicks for a knock
}

// where the falling glob is, 0..1 of its fall (null before it starts falling)
function globProgress(c) {
  const start = crustCfg.warn - GLOB_FALL;
  if (c.t <= start) return null;
  return Math.min(1, (c.t - start) / GLOB_FALL);
}

function globY(u, p) {
  return lerp(LAYOUT.ceilingY + 12, p.y - 10, u * u);
}

function spawnCrust() {
  if (crusts.length >= crustCfg.maxActive) return;

  // candidates: unfinished bridges that have no crust yet
  const candidates = [];
  for (let i = 0; i < bridges.length; i++) {
    if (bridges[i].done) continue;
    if (crusts.some(c => c.node === i)) continue;
    candidates.push(i);
  }
  if (candidates.length === 0) return;

  // often pick the filter the player is working on, so they must react quickly
  let node;
  if (candidates.includes(selected) && Math.random() < 0.6) node = selected;
  else node = candidates[Math.floor(Math.random() * candidates.length)];

  const shape = [];
  for (let k = 0; k < 18; k++) shape.push(0.92 + Math.random() * 0.25);

  crusts.push({
    node,
    state: 'warn',
    t: 0,
    hp: crustCfg.hp,
    lastAngle: 0,
    hit: 0,                 // flashes while the player is wearing it down
    chipCool: 0,            // pause between chip sounds
    globSnd: false,         // has the falling-glob sound played yet
    shape
  });
  snd('crustWarn');
  showToast('Slag crust forming on #' + (node + 1) + '!');
}

function updateCrusts(dt) {
  for (const p of polariscopes) p.crusted = false;
  if (!crustCfg.enabled) return;

  const running = !game.complete && !game.timeUp && !game.timerPaused;

  // spawn timer
  if (running) {
    crustCfg.timer -= dt;
    if (crustCfg.timer <= 0) {
      spawnCrust();
      crustCfg.timer += crustCfg.interval;
    }
  }

  for (let i = crusts.length - 1; i >= 0; i--) {
    const c = crusts[i];
    const p = polariscopes[c.node];

    // a finished bridge no longer needs its crust
    if (bridges[c.node].done) { crusts.splice(i, 1); continue; }

    if (c.state === 'active') p.crusted = true;
    if (!running) continue;

    c.t += dt;
    c.hit = Math.max(0, c.hit - dt * 4);
    c.chipCool = Math.max(0, c.chipCool - dt);

    if (c.state === 'warn') {
      // a trail of embers follows the falling glob
      const u = globProgress(c);
      if (u !== null) {
        if (!c.globSnd) { c.globSnd = true; snd('globFall'); }
        if (Math.random() < 0.8) {
          addParticle({
            x: p.x + (Math.random() - 0.5) * 6, y: globY(u, p),
            vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 20,
            life: 0.4, size: 2, color: '#ffb347', add: true, round: true
          });
        }
      }

      if (c.t >= crustCfg.warn) {
        // the crust lands: jam the filter and knock it to a new angle
        c.state = 'active';
        c.t = 0;
        kickFilter(p, 1.0, 2.2);
        c.lastAngle = p.angle;
        p.crusted = true;
        snd('crustLand');
        burstSparks(p.x, p.y, 14);
        spawnDebris(p.x, p.y - 10, 18, 0);
        addRing(p.x, p.y, '255, 150, 50', 74, 0.5, 4);
        addShake(5);
        addFlash('255, 140, 40', 0.22);
        showToast('Crust jammed #' + (c.node + 1) + '! Spin the filter!');
      }
    } else {
      // every bit of rotation wears the crust down
      const d = Math.abs(angleDiff(p.angle, c.lastAngle));
      c.lastAngle = p.angle;
      if (d > 0.002) {
        c.hp -= d;
        c.hit = 1;
        if (c.chipCool <= 0) { snd('chip'); c.chipCool = 0.09; }
        // chips fly off while it is being worn down
        if (Math.random() < 0.5) spawnDebris(p.x, p.y, 1, Math.min(1, c.t / crustCfg.life));
      }

      if (c.hp <= 0) {
        // cracked: it falls away in pieces and knocks the filter off its angle again
        const cooled = Math.min(1, c.t / crustCfg.life);
        snd('crack');
        spawnDebris(p.x, p.y, 28, cooled);
        burstSparks(p.x, p.y, 10);
        addRing(p.x, p.y, '255, 220, 150', 80, 0.5, 3);
        addShake(3.5);
        addFlash('255, 220, 160', 0.12);
        kickFilter(p, 0.4, 0.9);
        p.crusted = false;
        crusts.splice(i, 1);
        showToast('Crust cracked! Re-aim #' + (c.node + 1));
      } else if (c.t >= crustCfg.life) {
        // hardened: time penalty, grey dust and another knock
        game.timeLeft -= crustCfg.penalty;
        snd('harden');
        spawnDebris(p.x, p.y, 16, 1);
        addRing(p.x, p.y, '255, 90, 70', 70, 0.5, 3);
        addShake(4);
        addFlash('255, 60, 40', 0.2);
        kickFilter(p, 1.0, 2.2);
        p.crusted = false;
        crusts.splice(i, 1);
        showToast('Crust hardened! -' + crustCfg.penalty + 's');
      }
    }
  }
}

function drawCrusts() {
  for (const c of crusts) {
    const p = polariscopes[c.node];

    if (c.state === 'warn') {
      // pulsing orange warning ring while the crust forms
      const pulse = 0.5 + 0.5 * Math.sin(game.time * 12);
      ctx.strokeStyle = `rgba(255, 120, 30, ${0.4 + pulse * 0.5})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + 12 + pulse * 4, 0, Math.PI * 2);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = 'bold 10px monospace';
      ctx.fillStyle = pulse > 0.5 ? '#ff9a3c' : '#ffd27a';
      ctx.fillText('CRUST FORMING', p.x, p.y + p.r + 76);
      ctx.textAlign = 'left';

      // the molten glob falling from the ceiling toward the filter
      const u = globProgress(c);
      if (u !== null) {
        const gy = globY(u, p);
        const tail = ctx.createLinearGradient(0, gy - 40, 0, gy);
        tail.addColorStop(0, 'rgba(255, 140, 40, 0)');
        tail.addColorStop(1, 'rgba(255, 170, 60, 0.7)');
        ctx.fillStyle = tail;
        ctx.fillRect(p.x - 4, gy - 40, 8, 40);

        const glow = ctx.createRadialGradient(p.x, gy, 1, p.x, gy, 14);
        glow.addColorStop(0, '#fff2b0');
        glow.addColorStop(0.4, '#ff9a3c');
        glow.addColorStop(1, 'rgba(255, 100, 20, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, gy, 14, 0, Math.PI * 2);
        ctx.fill();
      }
      continue;
    }

    // active crust: a lumpy blob over the glass that cools from orange to grey
    const cool = Math.min(1, c.t / crustCfg.life);
    const damage = 1 - Math.max(0, c.hp) / crustCfg.hp;
    const shake = c.hit * 2.5;
    const cx = p.x + Math.sin(game.time * 70) * shake;
    const cy = p.y + Math.cos(game.time * 63) * shake;
    const R = p.r + 3;

    const hotR = Math.round(lerp(255, 78, cool));
    const hotG = Math.round(lerp(130, 66, cool));
    const hotB = Math.round(lerp(40, 60, cool));

    ctx.save();
    if (cool < 0.6) {
      ctx.shadowColor = 'rgba(255, 120, 30, 0.9)';
      ctx.shadowBlur = 16 * (1 - cool);
    }
    const g = ctx.createRadialGradient(cx - 6, cy - 6, 4, cx, cy, R + 4);
    g.addColorStop(0, `rgb(${hotR}, ${hotG}, ${hotB})`);
    g.addColorStop(1, `rgb(${Math.round(hotR * 0.45)}, ${Math.round(hotG * 0.45)}, ${Math.round(hotB * 0.45)})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    for (let k = 0; k < c.shape.length; k++) {
      const a = (k / c.shape.length) * Math.PI * 2;
      const rr = R * c.shape[k];
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#1a1210';
    ctx.lineWidth = 3;
    ctx.stroke();

    // glowing cracks appear as the crust is worn down
    const cracks = Math.floor(damage * 8);
    ctx.strokeStyle = 'rgba(255, 210, 120, 0.9)';
    ctx.lineWidth = 1.6;
    for (let j = 0; j < cracks; j++) {
      const a = j * 0.8 + 0.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R * 0.9, cy + Math.sin(a) * R * 0.9);
      ctx.stroke();
    }
    ctx.restore();

    // bars under the filter: crack progress (orange) and time before it hardens (grey)
    const bw = 70;
    const bx = p.x - bw / 2;
    const by = p.y + p.r + 62;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(bx, by, bw, 6);
    ctx.fillStyle = '#ffb347';
    ctx.fillRect(bx, by, bw * damage, 6);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(bx, by + 8, bw, 4);
    ctx.fillStyle = cool > 0.7 ? '#ff6a5a' : '#9a8a80';
    ctx.fillRect(bx, by + 8, bw * (1 - cool), 4);

    ctx.textAlign = 'center';
    ctx.font = 'bold 10px monospace';
    ctx.fillStyle = Math.floor(game.time * 5) % 2 === 0 ? '#ffd27a' : '#ff9a3c';
    ctx.fillText('SPIN IT!', p.x, by + 24);
    ctx.textAlign = 'left';
  }
}

// ---------- Tutorial (Level 1 hints) ----------
// A short chain of steps that teaches the mechanic. Each step names the filter
// to focus on and the message to show. The timer waits until bridge 1 is done.
const TUTORIAL_STEPS = [
  { focus: 0, text: 'Click filter #1 and drag it, or press A / D to rotate it.' },
  { focus: 0, text: 'Turn until the meter passes the white tick and the ring turns green.' },
  { focus: 0, text: 'Hold the ring green until the bridge bar fills.' },
  { focus: 1, text: 'Bridge 1 done! The timer starts now. Press 2 or Tab to pick filter #2.' },
  { focus: 1, text: 'Rotate filter #2 into its green zone. Small, slow turns work best.' },
  { focus: 2, text: 'Last one! Press 3 or Tab and highlight bridge #3.' }
];
const TUTORIAL_DONE = TUTORIAL_STEPS.length;      // step number when the tutorial is over

const tutorial = { active: false, step: 0, moved: 0, prev: 0 };

function resetTutorial() {
  tutorial.active = !!game.levelData.hints;
  tutorial.step = 0;
  tutorial.moved = 0;
  tutorial.prev = 0;
  game.timerPaused = tutorial.active;
}

function updateTutorial(dt) {
  const T = tutorial;
  if (!T.active) return;

  const p0 = polariscopes[0];

  // how far has the player turned filter #1 so far?
  T.moved += Math.abs(angleDiff(p0.angle, T.prev));
  T.prev = p0.angle;

  if (T.step === 0 && (T.moved > 0.35 || p0.inZone)) T.step = 1;
  if (T.step === 1 && (p0.inZone || bridges[0].done)) T.step = 2;
  if (T.step === 2 && bridges[0].done) T.step = 3;
  if (T.step === 3 && selected === 1) T.step = 4;
  if (T.step >= 3 && T.step <= 4 && bridges[1].done) T.step = 5;
  if (T.step === 5 && bridges[2].done) T.step = TUTORIAL_DONE;
  if (game.complete) T.step = TUTORIAL_DONE;

  // the countdown only starts once the first bridge is finished
  game.timerPaused = T.step < 3;
}

function tutorialVisible() {
  return tutorial.active && tutorial.step < TUTORIAL_DONE && game.state === 'playing';
}

// pulsing ring and a turn-direction arrow on the filter the tutorial is talking about
function drawTutorialFocus() {
  if (!tutorialVisible()) return;
  const p = polariscopes[TUTORIAL_STEPS[tutorial.step].focus];
  if (!p) return;

  // pulsing ring
  const pulse = 0.5 + 0.5 * Math.sin(game.time * 5);
  ctx.strokeStyle = `rgba(255, 210, 122, ${0.45 + pulse * 0.45})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.r + 16 + pulse * 4, 0, Math.PI * 2);
  ctx.stroke();

  // direction arrow: shows which way to turn (only while the filter is outside its zone)
  if (p.inZone) return;
  if (tutorial.step === 3 || tutorial.step === 2) return;

  // filters repeat every 180 deg, so work with doubled angles to find the short way round
  const need = -angleDiff(2 * (p.angle - p.target), 0) / 2;     // radians, -90 to +90 deg
  const dir = need >= 0 ? 1 : -1;
  const R = p.r + 24;
  const start = -dir * 0.7;
  const end = dir * 0.7;

  ctx.strokeStyle = '#ffd27a';
  ctx.fillStyle = '#ffd27a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(p.x, p.y, R, start, end, dir < 0);
  ctx.stroke();

  // arrow head at the end of the arc
  const tx = p.x + Math.cos(end) * R;
  const ty = p.y + Math.sin(end) * R;
  const tanX = -Math.sin(end) * dir;
  const tanY = Math.cos(end) * dir;
  const norX = Math.cos(end);
  const norY = Math.sin(end);
  ctx.beginPath();
  ctx.moveTo(tx + tanX * 6, ty + tanY * 6);
  ctx.lineTo(tx - tanX * 6 + norX * 7, ty - tanY * 6 + norY * 7);
  ctx.lineTo(tx - tanX * 6 - norX * 7, ty - tanY * 6 - norY * 7);
  ctx.closePath();
  ctx.fill();
}

// hint banner under the HUD
function drawTutorialPanel() {
  if (!tutorialVisible()) return;
  const W = game.width;
  const step = TUTORIAL_STEPS[tutorial.step];

  const pw = 700, ph = 44;
  const px = W / 2 - pw / 2, py = 44;
  ctx.fillStyle = 'rgba(20, 10, 5, 0.9)';
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = '#ffd27a';
  ctx.lineWidth = 2;
  ctx.strokeRect(px, py, pw, ph);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe9c0';
  ctx.font = '14px monospace';
  ctx.fillText(step.text, W / 2, py + 19);

  // progress dots
  for (let i = 0; i < TUTORIAL_STEPS.length; i++) {
    ctx.fillStyle = i < tutorial.step ? '#7dff9a' : (i === tutorial.step ? '#ffd27a' : '#5a4636');
    ctx.beginPath();
    ctx.arc(W / 2 + (i - (TUTORIAL_STEPS.length - 1) / 2) * 16, py + 34, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = 'left';
}

// ---------- Hazard briefing (Level 2) ----------
const INTRO_SECONDS = 7;

function introVisible() {
  return game.state === 'playing' && !!game.levelData.intro && game.introTime < INTRO_SECONDS;
}

function drawIntroPanel() {
  if (!introVisible()) return;
  const W = game.width;
  const lines = game.levelData.intro;

  // fade out during the last second
  const a = Math.min(1, (INTRO_SECONDS - game.introTime) * 1.2);
  const pw = 640, ph = 84;
  const px = W / 2 - pw / 2, py = 44;

  ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(20, 10, 5, 0.92)';
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = '#ff9a3c';
  ctx.lineWidth = 2;
  ctx.strokeRect(px, py, pw, ph);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffb066';
  ctx.font = 'bold 13px monospace';
  ctx.fillText(game.levelData.name.toUpperCase() + ' - HAZARDS', W / 2, py + 19);
  ctx.fillStyle = '#ffe9c0';
  ctx.font = '13px monospace';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], W / 2, py + 40 + i * 17);
  }
  ctx.textAlign = 'left';
  ctx.globalAlpha = 1;
}

// ---------- HUD ----------
function showToast(text) {
  game.toast.text = text;
  game.toast.life = 2.2;
}

function formatTime(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function updateHUD(dt) {
  // countdown runs only while the level is being played (and not paused by the tutorial)
  if (game.state === 'playing' && !game.complete && !game.timeUp && !game.timerPaused) {
    game.timeLeft -= dt;
  }
  // a hardened crust can push the clock below zero, so check every frame
  if (game.state === 'playing' && !game.complete && !game.timeUp && game.timeLeft <= 0) {
    game.timeLeft = 0;
    game.timeUp = true;
  }
  game.toast.life = Math.max(0, game.toast.life - dt);
}

function drawHUD() {
  const W = game.width;

  // top bar sits inside the ceiling beam
  ctx.fillStyle = 'rgba(10, 6, 4, 0.9)';
  ctx.fillRect(0, 0, W, LAYOUT.ceilingY - 4);
  ctx.fillStyle = '#ff7a1a';
  ctx.fillRect(0, LAYOUT.ceilingY - 5, W, 1);

  ctx.textBaseline = 'middle';
  const cy = (LAYOUT.ceilingY - 5) / 2;

  // level + selected filter (left)
  ctx.font = 'bold 16px monospace';
  ctx.fillStyle = '#ffb066';
  ctx.fillText('LEVEL ' + game.level, 16, cy);
  ctx.font = '13px monospace';
  ctx.fillStyle = '#c9a07a';
  ctx.fillText('Filter #' + (selected + 1), 112, cy);

  // progress bar (center): one segment per bridge, partial fill while holding
  const barW = 300, barH = 16;
  const barX = W / 2 - barW / 2;
  const barY = cy - barH / 2;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(barX, barY, barW, barH);

  let sum = 0;
  for (const b of bridges) sum += b.done ? 1 : b.progress;
  const frac = bridges.length ? sum / bridges.length : 0;
  ctx.fillStyle = game.complete ? '#7dff9a' : '#ffb347';
  ctx.fillRect(barX, barY, barW * frac, barH);

  // segment dividers
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  for (let i = 1; i < bridges.length; i++) {
    ctx.fillRect(barX + (barW * i) / bridges.length - 1, barY, 2, barH);
  }
  ctx.strokeStyle = '#7a5a42';
  ctx.lineWidth = 1;
  ctx.strokeRect(barX, barY, barW, barH);

  ctx.textAlign = 'center';
  ctx.font = 'bold 12px monospace';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('BRIDGES ' + game.bridgesDone + ' / ' + game.bridgesTotal, W / 2, cy + 1);

  // timer (right): grey while paused, flashes red when under 15 seconds
  ctx.textAlign = 'right';
  ctx.font = 'bold 18px monospace';
  const low = game.timeLeft < 15 && !game.complete && !game.timerPaused;
  const blink = Math.floor(game.time * 4) % 2 === 0;
  if (game.timerPaused) ctx.fillStyle = '#8a6a50';
  else if (low) ctx.fillStyle = blink ? '#ff4a3a' : '#ffb0a0';
  else ctx.fillStyle = '#ffd27a';
  ctx.fillText('TIME ' + formatTime(game.timeLeft) + (game.timerPaused ? ' (paused)' : ''), W - 16, cy);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // water gauge (only on levels with rising water)
  drawWaterGauge();

  // controls hint (bottom, over the floor)
  ctx.font = '12px monospace';
  ctx.fillStyle = '#8a6a50';
  ctx.textAlign = 'center';
  let hint = 'Drag / wheel / A-D: rotate     1-' + polariscopes.length + ', Tab, Q, E: select     Esc: menu';
  if (leverCfg.enabled) {
    hint = 'Rotate: drag / A-D     Select: 1-' + polariscopes.length + ' / Tab     Power: F, Space or click lever     Esc: menu';
  }
  ctx.fillText(hint, W / 2, game.height - 14);
  ctx.textAlign = 'left';

  // toast message (bridge completed, level name, etc.); sits below any banner that is showing
  if (game.toast.life > 0) {
    let ty = 52;
    if (tutorialVisible()) ty = 94;
    else if (introVisible()) ty = 134;
    const a = Math.min(1, game.toast.life * 2);
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(W / 2 - 160, ty, 320, 28);
    ctx.fillStyle = '#7dff9a';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(game.toast.text, W / 2, ty + 19);
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  }
}

// small speaker label in the bottom-left corner (M toggles it)
function drawSoundIndicator() {
  const muted = !!(window.Sound && window.Sound.muted);
  const missing = !window.Sound;
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.fillStyle = muted || missing ? '#b8584a' : '#8a6a50';
  ctx.fillText(missing ? 'SOUND N/A' : (muted ? 'SOUND OFF [M]' : 'SOUND ON [M]'), 12, game.height - 14);
}

// ---------- Shared UI helpers ----------
function drawButton(r, label, hover, color, active) {
  ctx.fillStyle = hover ? color.hover : color.base;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.strokeStyle = active ? '#ffffff' : '#ffd27a';
  ctx.lineWidth = active ? 4 : 3;
  ctx.strokeRect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = '#1a0f08';
  ctx.font = 'bold 20px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, r.x + r.w / 2, r.y + r.h / 2 + 7);
  ctx.textAlign = 'left';
}

function drawStar(cx, cy, radius, filled) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = filled ? '#ffd27a' : 'rgba(255,255,255,0.12)';
  ctx.fill();
  ctx.strokeStyle = filled ? '#fff0b0' : '#6a5040';
  ctx.lineWidth = 2;
  ctx.stroke();
}

const BTN_ORANGE = { base: '#c8641a', hover: '#ff9a3c' };
const BTN_GREEN = { base: '#3c9a52', hover: '#6bdc82' };

// ---------- Level loading ----------
// Reads a level from LEVELS and rebuilds everything that depends on it.
function loadLevel(n) {
  const index = Math.max(1, Math.min(LEVELS.length, n)) - 1;
  const L = LEVELS[index];

  game.level = L.id;
  game.levelData = L;
  game.timeLimit = L.timeLimit;
  game.timeLeft = L.timeLimit;
  game.timeUp = false;
  game.lastTickSec = 99;
  game.floodFail = false;
  game.loseReason = 'time';
  game.complete = false;
  game.endDelay = 0;
  game.introTime = 0;
  game.stars = 0;
  game.toast.life = 0;

  CONFIG.zone = L.zone;
  CONFIG.holdTime = L.holdTime;
  CONFIG.drainTime = L.drainTime;
  LAYOUT.bridgeW = L.bridgeW;

  setupPolariscopes();
  setupBridges();
  resetTutorial();
  resetWater();
  setupLevers();
  setupCrusts();
  clearFx();
}

// ---------- Game states ----------
// menu    -> title screen, pick a level
// playing -> the level runs (timer, filters, bridges)
// win     -> every bridge highlighted
// lose    -> timer ran out, or every needed lever drowned
const levelButtons = [
  { x: 290, y: 325, w: 180, h: 54 },
  { x: 490, y: 325, w: 180, h: 54 }
];
const endButtons = {
  retry: { x: 250, y: 335, w: 220, h: 46 },
  menu:  { x: 490, y: 335, w: 220, h: 46 }
};

// put the current level back to its starting condition
function resetLevel() {
  loadLevel(game.level);
}

function startGame(level) {
  if (level) game.level = level;
  loadLevel(game.level);
  game.state = 'playing';
  canvas.style.cursor = 'default';
  snd('start');
  sound('musicStart', game.level);
  showToast('Level ' + game.level + ': ' + game.levelData.name);
}

function goToMenu() {
  game.state = 'menu';
  loadLevel(game.level);
  canvas.style.cursor = 'default';
  sound('musicStop');
  sound('setCharge', 0);
}

// switch to the win or lose screen
function endGame(won) {
  game.state = won ? 'win' : 'lose';
  game.stateTime = 0;
  sound('musicStop');
  sound('setCharge', 0);
  if (won) {
    const ratio = game.timeLeft / game.timeLimit;
    game.stars = ratio >= 0.5 ? 3 : (ratio >= 0.25 ? 2 : 1);
    snd('win');
    spawnConfetti();
    addFlash('255, 240, 180', 0.18);
  } else {
    game.loseReason = game.floodFail && !game.timeUp ? 'flood' : 'time';
    snd(game.loseReason === 'flood' ? 'flood' : 'lose');
    addShake(5);
    addFlash('255, 50, 30', 0.25);
  }
}

function updateMenu(dt) {
  let hoverIdx = -1;
  for (let i = 0; i < levelButtons.length; i++) {
    if (overRect(levelButtons[i])) hoverIdx = i;
  }
  canvas.style.cursor = hoverIdx >= 0 ? 'pointer' : 'default';

  // hovering a button previews that level
  if (hoverIdx >= 0 && game.level !== hoverIdx + 1) game.level = hoverIdx + 1;

  // left / right arrows change the selected level
  if (wasPressed('ArrowLeft')) { game.level = Math.max(1, game.level - 1); snd('ui'); }
  if (wasPressed('ArrowRight')) { game.level = Math.min(LEVELS.length, game.level + 1); snd('ui'); }

  if (input.mouse.clicked && hoverIdx >= 0) startGame(hoverIdx + 1);
  else if (wasPressed('Digit1')) startGame(1);
  else if (wasPressed('Digit2')) startGame(2);
  else if (wasPressed('Enter', 'Space')) startGame(game.level);
}

// sounds and music that follow what is happening on screen
function updateSoundTriggers(dt) {
  // chime the moment a filter reaches its zone
  for (const p of polariscopes) {
    if (p.inZone && !p.wasInZone) snd('zone');
    p.wasInZone = p.inZone;
  }

  // charge hum rises with the best bridge progress among lit filters
  let charge = 0;
  for (const b of bridges) {
    if (!b.done && polariscopes[b.source].inZone) charge = Math.max(charge, b.progress);
  }
  sound('setCharge', charge);

  // music gets faster as time runs short or the water climbs
  const timeTension = game.timeLeft < 20 && !game.timerPaused ? 1 - game.timeLeft / 20 : 0;
  sound('setIntensity', Math.max(timeTension, waterFraction() * 0.6));

  // a beep every second during the last ten seconds
  if (!game.timerPaused && !game.complete && !game.timeUp && game.timeLeft > 0 && game.timeLeft <= 10) {
    const s = Math.ceil(game.timeLeft);
    if (s !== game.lastTickSec) {
      snd('lowTick');
      game.lastTickSec = s;
    }
  }
}

function updatePlaying(dt) {
  if (wasPressed('Escape')) {
    goToMenu();
    return;
  }

  game.introTime += dt;

  updatePolariscopes(dt);
  updateCrusts(dt);
  updateWater(dt);
  updateLevers(dt);
  updateBridges(dt);
  updateTutorial(dt);
  updateHUD(dt);
  updateSoundTriggers(dt);

  // pointer cursor when hovering a lever
  let overLever = false;
  for (const L of levers) if (overRect(L.hit)) overLever = true;
  canvas.style.cursor = overLever ? 'pointer' : 'default';

  // short pause so the last flash or the final tick is visible, then switch screens
  if (game.complete || game.timeUp || game.floodFail) {
    game.endDelay += dt;
    if (game.endDelay >= (game.complete ? 1.3 : 0.8)) endGame(game.complete);
  }
}

// win and lose share the same controls
function updateEnd(dt) {
  game.stateTime += dt;

  const over = overRect(endButtons.retry) || overRect(endButtons.menu);
  canvas.style.cursor = over && game.stateTime > 0.4 ? 'pointer' : 'default';

  // ignore input briefly so a stray key or click does not skip the screen
  if (game.stateTime < 0.4) return;

  if ((input.mouse.clicked && overRect(endButtons.retry)) || wasPressed('KeyR', 'Enter', 'Space')) {
    startGame();
  } else if ((input.mouse.clicked && overRect(endButtons.menu)) || wasPressed('Escape')) {
    snd('ui');
    goToMenu();
  }
}

function drawMenu() {
  const W = game.width;

  // dim the scene behind the menu
  ctx.fillStyle = 'rgba(8, 4, 2, 0.68)';
  ctx.fillRect(0, 0, W, game.height);

  ctx.textAlign = 'center';

  // title with a pulsing glow
  const glow = 14 + Math.sin(game.time * 2.5) * 6;
  ctx.shadowColor = '#ff7a1a';
  ctx.shadowBlur = glow;
  ctx.fillStyle = '#ffb066';
  ctx.font = 'bold 46px monospace';
  ctx.fillText('CRUCIBLE POLARISCOPE', W / 2, 120);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#c9a07a';
  ctx.font = '16px monospace';
  ctx.fillText('Reveal the stress lines before the slag cools', W / 2, 156);

  // how to play
  ctx.font = '14px monospace';
  ctx.fillStyle = '#e8c9a0';
  const lines = [
    'Rotate each cross-filter until its meter turns green.',
    'Hold the angle to reveal the stress lines in the bridge.',
    'Highlight every bridge before the timer runs out.'
  ];
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], W / 2, 212 + i * 26);
  }
  ctx.fillStyle = '#8a6a50';
  ctx.font = '13px monospace';
  ctx.fillText('Rotate: drag / mouse wheel / A-D     Select: number keys, Tab, Q, E     Sound: M', W / 2, 300);

  // level buttons (the selected level has a white border)
  for (let i = 0; i < levelButtons.length; i++) {
    const b = levelButtons[i];
    drawButton(b, 'LEVEL ' + (i + 1), overRect(b), BTN_ORANGE, game.level === i + 1);
  }

  // description of the selected level
  const L = LEVELS[game.level - 1];
  ctx.fillStyle = '#ffd27a';
  ctx.font = 'bold 15px monospace';
  ctx.fillText(L.name, W / 2, 406);
  ctx.fillStyle = '#c9a07a';
  ctx.font = '13px monospace';
  ctx.fillText(L.desc, W / 2, 428);

  // blinking prompt
  if (Math.floor(game.time * 1.6) % 2 === 0) {
    ctx.fillStyle = '#ffd27a';
    ctx.font = '13px monospace';
    ctx.fillText('Click a level, press 1 / 2, or ENTER to start the selected one', W / 2, 470);
  }

  ctx.textAlign = 'left';
}

// win / lose overlay panel
function drawEndScreen() {
  const W = game.width;
  const won = game.state === 'win';
  const flood = !won && game.loseReason === 'flood';
  const a = Math.min(1, game.stateTime * 3);          // fade-in

  // coloured tint over the scene
  ctx.fillStyle = won ? `rgba(10, 40, 20, ${0.6 * a})` : `rgba(50, 8, 4, ${0.65 * a})`;
  ctx.fillRect(0, 0, W, game.height);

  ctx.save();
  ctx.globalAlpha = a;
  ctx.translate(0, (1 - a) * -24);

  // panel
  const px = 220, py = 120, pw = 520, ph = 290;
  ctx.fillStyle = 'rgba(16, 9, 6, 0.94)';
  ctx.fillRect(px, py, pw, ph);
  ctx.strokeStyle = won ? '#7dff9a' : '#ff6a5a';
  ctx.lineWidth = 3;
  ctx.strokeRect(px, py, pw, ph);

  ctx.textAlign = 'center';

  // heading
  ctx.shadowColor = won ? '#7dff9a' : '#ff4a3a';
  ctx.shadowBlur = 12;
  ctx.fillStyle = won ? '#7dff9a' : '#ff6a5a';
  ctx.font = 'bold 36px monospace';
  ctx.fillText(won ? 'STAGE CLEARED' : (flood ? 'FLOODED' : 'SLAG COOLED'), W / 2, py + 52);
  ctx.shadowBlur = 0;

  ctx.fillStyle = '#8a6a50';
  ctx.font = '13px monospace';
  ctx.fillText('Level ' + game.level + ': ' + game.levelData.name, W / 2, py + 76);

  if (won) {
    // stars appear one after another
    for (let i = 0; i < 3; i++) {
      const shown = game.stateTime > 0.3 + i * 0.3;
      const filled = shown && i < game.stars;
      drawStar(W / 2 + (i - 1) * 62, py + 120, 24, filled);
    }

    const used = game.timeLimit - game.timeLeft;
    ctx.fillStyle = '#e8c9a0';
    ctx.font = '16px monospace';
    ctx.fillText('Time used: ' + used.toFixed(1) + 's   |   Time left: ' + game.timeLeft.toFixed(1) + 's', W / 2, py + 182);
    ctx.fillStyle = '#c9a07a';
    ctx.font = '14px monospace';
    ctx.fillText('Bridges highlighted: ' + game.bridgesDone + ' / ' + game.bridgesTotal, W / 2, py + 208);
  } else {
    ctx.fillStyle = '#e8c9a0';
    ctx.font = '16px monospace';
    ctx.fillText(flood ? 'Every lever you still needed went under water.'
                       : 'Time ran out before every bridge was checked.', W / 2, py + 120);
    ctx.fillStyle = '#c9a07a';
    ctx.font = '14px monospace';
    ctx.fillText('Bridges highlighted: ' + game.bridgesDone + ' / ' + game.bridgesTotal, W / 2, py + 152);
    ctx.fillStyle = '#8a6a50';
    ctx.fillText(flood ? 'Tip: watch the red "!" and finish that bridge first.'
                       : 'Tip: hold each filter in the green zone until the bar fills.', W / 2, py + 184);
  }

  // buttons
  drawButton(endButtons.retry, won ? 'PLAY AGAIN' : 'TRY AGAIN', overRect(endButtons.retry), won ? BTN_GREEN : BTN_ORANGE);
  drawButton(endButtons.menu, 'MENU', overRect(endButtons.menu), BTN_ORANGE);

  // key hints
  ctx.fillStyle = '#8a6a50';
  ctx.font = '12px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('R / Enter: ' + (won ? 'play again' : 'try again') + '     Esc: menu     M: sound', W / 2, py + ph - 14);

  ctx.textAlign = 'left';
  ctx.restore();
}

// ---------- Update ----------
function update(dt) {
  game.time += dt;

  if (game.state === 'menu') updateMenu(dt);
  else if (game.state === 'playing') updatePlaying(dt);
  else updateEnd(dt);                       // win or lose

  updateBubbles(dt);
  updateSteam(dt);
  updateFx(dt);                             // particles, rings, shake, flash
  sound('setWater', waterFraction());       // water ambience follows the tide

  endInputFrame();   // must stay LAST in update
}

// ---------- Draw helpers ----------
function drawBackground() {
  ctx.drawImage(wallCanvas, 0, 0);

  // furnace glow rising from the pool
  const p = LAYOUT.pool;
  const pulse = 0.28 + Math.sin(game.time * 2) * 0.05;
  const glow = ctx.createRadialGradient(
    p.x + p.w / 2, p.y, 20,
    p.x + p.w / 2, p.y, 420
  );
  glow.addColorStop(0, `rgba(255,120,30,${pulse})`);
  glow.addColorStop(1, 'rgba(255,120,30,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, game.width, game.height);
}

function drawCeiling() {
  // main beam
  ctx.fillStyle = '#0f0a08';
  ctx.fillRect(0, 0, game.width, LAYOUT.ceilingY);
  ctx.fillStyle = '#2a1a12';
  ctx.fillRect(0, LAYOUT.ceilingY - 6, game.width, 6);

  // support pillars
  const pillars = [0, 150, 810, 920];
  for (const x of pillars) {
    ctx.fillStyle = '#1b120d';
    ctx.fillRect(x, LAYOUT.ceilingY, 40, LAYOUT.floorY - LAYOUT.ceilingY);
    ctx.fillStyle = 'rgba(255,140,50,0.12)';
    ctx.fillRect(x + 34, LAYOUT.ceilingY, 6, LAYOUT.floorY - LAYOUT.ceilingY);
  }
  // (hanging chains belong to each polariscope)
}

function drawFloor() {
  const fy = LAYOUT.floorY;
  ctx.fillStyle = '#17100c';
  ctx.fillRect(0, fy, game.width, game.height - fy);

  // top edge highlight
  ctx.fillStyle = '#4a3326';
  ctx.fillRect(0, fy, game.width, 4);

  // metal floor plates
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let x = 0; x < game.width; x += 80) {
    ctx.strokeRect(x, fy + 8, 80, game.height - fy - 8);
  }
}

function drawSlagPool() {
  const p = LAYOUT.pool;

  // stone basin
  ctx.fillStyle = '#2b1d15';
  ctx.fillRect(p.x - 14, p.y - 8, p.w + 28, p.h + 12);

  // molten body
  const g = ctx.createLinearGradient(0, p.y, 0, p.y + p.h);
  g.addColorStop(0, '#ffd27a');
  g.addColorStop(0.4, '#ff8a1f');
  g.addColorStop(1, '#b8330a');
  ctx.fillStyle = g;

  ctx.beginPath();
  ctx.moveTo(p.x, p.y + p.h);
  for (let x = 0; x <= p.w; x += 8) {
    const wave = Math.sin(x * 0.04 + game.time * 2.2) * 3 +
                 Math.sin(x * 0.09 - game.time * 1.4) * 2;
    ctx.lineTo(p.x + x, p.y + wave);
  }
  ctx.lineTo(p.x + p.w, p.y + p.h);
  ctx.closePath();
  ctx.fill();

  // bubbles
  for (const b of bubbles) {
    ctx.globalAlpha = Math.max(b.life, 0);
    ctx.fillStyle = '#ffe3a8';
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // front rim
  ctx.fillStyle = '#3a281c';
  ctx.fillRect(p.x - 14, p.y + p.h - 4, p.w + 28, 8);
}

// ---------- Draw ----------
function draw() {
  ctx.clearRect(0, 0, game.width, game.height);

  // the whole hall shakes; the HUD and menus stay steady
  ctx.save();
  if (fx.shake > 0.15) {
    ctx.translate((Math.random() - 0.5) * 2 * fx.shake, (Math.random() - 0.5) * 2 * fx.shake);
  }
  drawBackground();
  drawCeiling();
  drawFloor();
  drawSlagPool();
  drawBridges();
  drawLevers();           // before the water so drowned levers look submerged
  drawWater();            // in front of the pool, supports and levers, behind the filters
  drawPolariscopes();
  drawCrusts();           // on top of the filters they jam
  drawParticles();        // sparks, debris, droplets, embers and confetti
  drawRings();
  ctx.restore();

  drawScreenFx();         // flash and the red low-time pulse

  if (game.state === 'menu') {
    drawMenu();
    drawSoundIndicator();
    return;
  }

  drawTutorialFocus();
  drawHUD();
  drawTutorialPanel();
  drawIntroPanel();

  if (game.state === 'win' || game.state === 'lose') drawEndScreen();
  drawSoundIndicator();
}

// ---------- Start ----------
loadLevel(1);          // builds the scene behind the menu

// ---------- Loop ----------
let last = performance.now();
function loop(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);