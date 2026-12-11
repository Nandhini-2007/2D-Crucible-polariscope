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
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'Tab'].includes(e.code)) {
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

// ---------- Polariscopes (cross-filter mechanisms) ----------
// Each polariscope hangs from the ceiling: lamp -> fixed polarizer -> rotating
// cross-filter (analyzer) -> beam shining down onto the bridge area.
// "target" is the filter angle (radians, symmetric every 180 deg) that makes
// the stress lines clearest. Phase 5 and 6 will use "align" to reveal them.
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
    dragging: false,
    dragStartAngle: 0,
    dragStartFilter: 0
  };
}

let selected = 0;                   // index of the active polariscope

function setupPolariscopes() {
  polariscopes.length = 0;
  polariscopes.push(makePolariscope(300, 175, 50));
  polariscopes.push(makePolariscope(480, 175, 110));
  polariscopes.push(makePolariscope(660, 175, 20));
  selected = 0;
}
setupPolariscopes();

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

  // select with number keys or Tab / Q / E
  if (wasPressed('Digit1') && n > 0) selected = 0;
  if (wasPressed('Digit2') && n > 1) selected = 1;
  if (wasPressed('Digit3') && n > 2) selected = 2;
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
  }
}

function drawPolariscope(p, index) {
  const isSel = index === selected;
  const hover = polariscopeUnderMouse() === index;

  // support chains from the ceiling
  ctx.strokeStyle = '#4a3a30';
  ctx.lineWidth = 3;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(p.x, LAYOUT.ceilingY);
  ctx.lineTo(p.x, p.y - 62);
  ctx.stroke();
  ctx.setLineDash([]);

  // light beam (brighter when the filter is well aligned)
  const beamBottom = 345;
  const bright = 0.06 + p.align * 0.30;
  const bg = ctx.createLinearGradient(0, p.y, 0, beamBottom);
  bg.addColorStop(0, `rgba(255, 244, 210, ${bright + 0.1})`);
  bg.addColorStop(1, `rgba(255, 244, 210, ${bright * 0.4})`);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(p.x - 24, p.y + 22);
  ctx.lineTo(p.x + 24, p.y + 22);
  ctx.lineTo(p.x + 78, beamBottom);
  ctx.lineTo(p.x - 78, beamBottom);
  ctx.closePath();
  ctx.fill();

  // lamp housing
  ctx.fillStyle = '#2a1d16';
  ctx.fillRect(p.x - 34, p.y - 62, 68, 26);
  ctx.fillStyle = '#4a3326';
  ctx.fillRect(p.x - 34, p.y - 62, 68, 4);
  ctx.fillStyle = `rgba(255, 230, 160, ${0.6 + p.align * 0.4})`;
  ctx.fillRect(p.x - 22, p.y - 40, 44, 5);

  // fixed polarizer plate (does not rotate)
  ctx.fillStyle = '#6b5a4c';
  ctx.fillRect(p.x - 30, p.y - 32, 60, 6);

  // outer ring of the cross-filter
  ctx.fillStyle = '#3a2a20';
  ctx.beginPath();
  ctx.arc(p.x, p.y, p.r + 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = isSel ? '#ffd27a' : (hover ? '#ffb066' : '#7a5a42');
  ctx.lineWidth = isSel ? 4 : 3;
  ctx.stroke();

  // glass disc with polarization lines (rotates with the filter)
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.beginPath();
  ctx.arc(0, 0, p.r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = `rgba(150, 200, 255, ${0.18 + p.align * 0.25})`;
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

  // label and alignment meter
  const deg = (p.angle * 180 / Math.PI) % 180;
  ctx.textAlign = 'center';
  ctx.font = '13px monospace';
  ctx.fillStyle = isSel ? '#ffd27a' : '#c9a07a';
  ctx.fillText('#' + p.id + '  ' + deg.toFixed(0) + '\u00B0', p.x, p.y + p.r + 28);

  const mw = 70;
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillRect(p.x - mw / 2, p.y + p.r + 35, mw, 6);
  ctx.fillStyle = p.align > 0.9 ? '#7dff9a' : '#ff9a3c';
  ctx.fillRect(p.x - mw / 2, p.y + p.r + 35, mw * p.align, 6);
  ctx.textAlign = 'left';
}

function drawPolariscopes() {
  for (let i = 0; i < polariscopes.length; i++) drawPolariscope(polariscopes[i], i);
}

// ---------- Update ----------
function update(dt) {
  game.time += dt;

  updatePolariscopes(dt);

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
  // (hanging chains now belong to each polariscope)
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
  drawPolariscopes();

  // temporary debug text (removed in Phase 7 when the HUD arrives)
  ctx.fillStyle = '#ffb066';
  ctx.font = '16px monospace';
  ctx.fillText('Crucible Polariscope  |  Time: ' + game.time.toFixed(1) + 's', 60, 28);

  ctx.font = '13px monospace';
  ctx.fillText('Click/drag a filter, or 1-3 / Tab / Q / E to select, A/D or wheel to rotate', 60, 520);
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