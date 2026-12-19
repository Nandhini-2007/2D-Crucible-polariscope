// levers.js - Phase 13: lower control levers + 10-second submerge
// ---------------- ADAPTER: edit these to match your project ----------------
const ADAPTER = {
  canvas: () => document.getElementById('game'),          // your canvas
  waterY: () => water.y,                                  // current water surface Y (smaller = higher)
  raiseWater: (px) => { water.targetY = (water.targetY ?? water.y) - px; }, // see note below
  bridgeCount: () => bridges.length,                      // number of transparent bridges
  isPlaying: () => game.state === 'play',                 // your game-state check
};
// ----------------------------------------------------------------------------

const LEVER_CFG = {
  submergeInterval: 10,   // seconds between submerge ticks
  warnTime: 3,            // flash warning in last N seconds
  waterStep: 45,          // px the water rises each tick
  enabled: true,          // set false for calm Level 1 (Phase 11/16 will toggle)
};

const levers = {
  list: [],
  timer: LEVER_CFG.submergeInterval,
  tickCount: 0,
  flash: 0,
};

// Create levers low in the hall. Higher index = lower position = submerges first.
function initLevers(cfg = {}) {
  Object.assign(LEVER_CFG, cfg);
  const cv = ADAPTER.canvas();
  const baseY = cv.height - 60;
  const n = Math.max(1, ADAPTER.bridgeCount());
  levers.list = [];
  levers.timer = LEVER_CFG.submergeInterval;
  levers.tickCount = 0;
  for (let i = 0; i < n; i++) {
    levers.list.push({
      id: i,
      bridge: i,                                 // which bridge this lever powers
      x: 120 + i * ((cv.width - 240) / Math.max(1, n - 1 || 1)),
      y: baseY - (i % 3) * 55,                   // staggered heights
      w: 26, h: 54,
      on: true,                                  // pulled = lamp powered
      submerged: false,
    });
  }
}

function leverRect(l) { return { x: l.x - l.w / 2, y: l.y - l.h, w: l.w, h: l.h }; }

function toggleLever(l) {
  if (l.submerged) return false;                 // can't touch a drowned lever
  l.on = !l.on;
  return true;
}

// Click on a lever to toggle it
function leverClick(mx, my) {
  for (const l of levers.list) {
    const r = leverRect(l);
    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
      return toggleLever(l);
    }
  }
  return false;
}

// Number keys 1..9 toggle levers too
function leverKey(e) {
  const idx = parseInt(e.key, 10) - 1;
  if (idx >= 0 && levers.list[idx]) toggleLever(levers.list[idx]);
}

// Use this in your highlight logic (Phase 6): is this bridge's lamp powered?
function isBridgePowered(bridgeIndex) {
  const l = levers.list.find(v => v.bridge === bridgeIndex);
  return !l || (l.on && !l.submerged);
}

function updateLevers(dt) {
  if (!LEVER_CFG.enabled || !ADAPTER.isPlaying()) return;

  // 10-second submerge cycle
  levers.timer -= dt;
  if (levers.timer <= 0) {
    levers.timer += LEVER_CFG.submergeInterval;
    levers.tickCount++;
    levers.flash = 0.6;
    ADAPTER.raiseWater(LEVER_CFG.waterStep);
  }
  if (levers.flash > 0) levers.flash -= dt;

  // Any lever whose base is below the water surface is submerged
  const wy = ADAPTER.waterY();
  for (const l of levers.list) {
    if (!l.submerged && l.y > wy) {
      l.submerged = true;
      l.on = false;                              // power lost
    }
  }
}

function drawLevers(ctx) {
  for (const l of levers.list) {
    ctx.save();
    ctx.globalAlpha = l.submerged ? 0.45 : 1;

    // base plate
    ctx.fillStyle = '#3a3330';
    ctx.fillRect(l.x - 20, l.y - 6, 40, 8);

    // handle: tilts when on
    ctx.translate(l.x, l.y - 6);
    ctx.rotate(l.on ? -0.5 : 0.5);
    ctx.fillStyle = l.on ? '#ffb347' : '#7a6a60';
    ctx.fillRect(-4, -l.h + 6, 8, l.h - 6);
    ctx.beginPath();
    ctx.arc(0, -l.h + 6, 8, 0, Math.PI * 2);
    ctx.fillStyle = l.submerged ? '#555' : (l.on ? '#ff7a1a' : '#a33');
    ctx.fill();
    ctx.restore();

    // label
    ctx.fillStyle = '#ddd';
    ctx.font = '12px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(String(l.id + 1), l.x, l.y + 16);
    if (l.submerged) {
      ctx.fillStyle = '#6cf';
      ctx.fillText('SUBMERGED', l.x, l.y - l.h - 6);
    }
  }
}

function drawLeverHUD(ctx) {
  if (!LEVER_CFG.enabled) return;
  const cv = ADAPTER.canvas();
  const t = Math.max(0, levers.timer);
  const warn = t <= LEVER_CFG.warnTime;
  const blink = warn && Math.floor(performance.now() / 200) % 2 === 0;

  ctx.save();
  ctx.font = 'bold 16px monospace';
  ctx.textAlign = 'right';
  ctx.fillStyle = blink ? '#ff4040' : (warn ? '#ffb347' : '#9ad');
  ctx.fillText(`WATER RISES IN ${t.toFixed(1)}s`, cv.width - 16, 48);

  // progress bar
  const bw = 160, bx = cv.width - 16 - bw, by = 56;
  ctx.fillStyle = '#222'; ctx.fillRect(bx, by, bw, 8);
  ctx.fillStyle = warn ? '#ff4040' : '#4aa3ff';
  ctx.fillRect(bx, by, bw * (t / LEVER_CFG.submergeInterval), 8);

  // screen flash on tick
  if (levers.flash > 0) {
    ctx.fillStyle = `rgba(80,160,255,${levers.flash * 0.35})`;
    ctx.fillRect(0, 0, cv.width, cv.height);
  }
  ctx.restore();
}