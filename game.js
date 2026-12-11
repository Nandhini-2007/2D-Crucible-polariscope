const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const game = {
  state: 'playing',   // menu | playing | win | lose
  level: 1,
  time: 0,
  width: canvas.width,
  height: canvas.height
};

// ---------- Layout (reused by later phases) ----------
const LAYOUT = {
  ceilingY: 36,
  floorY: 490,
  pool: { x: 110, y: 438, w: 740, h: 52 }
};

// ---------- Input ----------
const input = {
  keys: {},          // currently held keys
  pressed: {},       // keys pressed this frame only
  mouse: { x: 0, y: 0, down: false, clicked: false },
  wheel: 0           // wheel delta this frame
};

window.addEventListener('keydown', e => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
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

// shortest signed difference between two angles (radians)
function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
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

// ---------- Test dial (temporary, replaced by real filters in Phase 4) ----------
const testDial = {
  x: 480,
  y: 250,
  radius: 60,
  angle: 0,
  speed: 2.6,        // radians per second (keyboard)
  dragging: false
};
let dragStartAngle = 0;
let dragStartDial = 0;

function updateTestDial(dt) {
  const d = testDial;

  // keyboard: A / D or Left / Right
  if (isHeld('KeyA', 'ArrowLeft')) d.angle -= d.speed * dt;
  if (isHeld('KeyD', 'ArrowRight')) d.angle += d.speed * dt;

  // mouse wheel
  d.angle += input.wheel * 0.15;

  // mouse drag: click on the dial, then rotate around its center
  const mx = input.mouse.x - d.x;
  const my = input.mouse.y - d.y;
  const dist = Math.hypot(mx, my);

  if (input.mouse.clicked && dist <= d.radius + 10) {
    d.dragging = true;
    dragStartAngle = Math.atan2(my, mx);
    dragStartDial = d.angle;
  }
  if (!input.mouse.down) d.dragging = false;

  if (d.dragging) {
    const current = Math.atan2(my, mx);
    d.angle = dragStartDial + angleDiff(current, dragStartAngle);
  }
}

function drawTestDial() {
  const d = testDial;
  ctx.save();
  ctx.translate(d.x, d.y);

  // outer ring
  ctx.strokeStyle = d.dragging ? '#ffd27a' : '#ff9a3c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, d.radius, 0, Math.PI * 2);
  ctx.stroke();

  // rotating bar (like a polarizing filter)
  ctx.rotate(d.angle);
  ctx.fillStyle = 'rgba(255, 210, 122, 0.85)';
  ctx.fillRect(-d.radius, -4, d.radius * 2, 8);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(d.radius, 0, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // angle readout in degrees (0 to 180, filters are symmetric)
  let deg = (d.angle * 180 / Math.PI) % 180;
  if (deg < 0) deg += 180;
  ctx.fillStyle = '#ffb066';
  ctx.font = '14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText('Angle: ' + deg.toFixed(0) + '°', d.x, d.y + d.radius + 28);
  ctx.fillText('A/D, wheel, or drag the dial', d.x, d.y + d.radius + 48);
  ctx.textAlign = 'left';
}

// ---------- Update ----------
function update(dt) {
  game.time += dt;

  updateTestDial(dt);

  if (Math.random() < dt * 6) spawnBubble();

  for (let i = bubbles.length - 1; i >= 0; i--) {
    const b = bubbles[i];
    b.y -= b.vy * dt;
    b.life -= dt * 0.7;
    if (b.life <= 0 || b.y < LAYOUT.pool.y) bubbles.splice(i, 1);
  }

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

  // hanging chains
  ctx.strokeStyle = '#4a3a30';
  ctx.lineWidth = 3;
  for (const x of [300, 480, 660]) {
    ctx.beginPath();
    ctx.setLineDash([6, 4]);
    ctx.moveTo(x, LAYOUT.ceilingY);
    ctx.lineTo(x, LAYOUT.ceilingY + 60);
    ctx.stroke();
  }
  ctx.setLineDash([]);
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
  drawBackground();
  drawCeiling();
  drawFloor();
  drawSlagPool();
  drawTestDial();

  // temporary debug text (removed in Phase 7 when the HUD arrives)
  ctx.fillStyle = '#ffb066';
  ctx.font = '16px monospace';
  ctx.fillText('Crucible Polariscope  |  Time: ' + game.time.toFixed(1) + 's', 60, 28);
}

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