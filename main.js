// Configuration
const CELL_SIZE = 40; // pixels per grid cell; canvas grows as rows/cols increase
let GRID_COLS = 22;
let GRID_ROWS = 18;
let CANVAS_WIDTH = GRID_COLS * CELL_SIZE;
let CANVAS_HEIGHT = GRID_ROWS * CELL_SIZE;

// Teams
const TEAM = { RED: 1, BLUE: -1};
const TEAM_COLOR = {
  [TEAM.RED]: '#ff3d3d',
  [TEAM.BLUE]: '#3d8bff',
};
const TEAM_PULSE_COLOR = {
  [TEAM.RED]: 'rgba(255,120,160,1)',
  [TEAM.BLUE]: 'rgba(120,170,255,1)',
};
const TEAM_SHOCK_COLOR = {
  [TEAM.RED]: 'rgba(255,160,200,1)',
  [TEAM.BLUE]: 'rgba(150,190,255,1)',
};
const TEAM_GLYPH = {
  [TEAM.RED]: '🟥',
  [TEAM.BLUE]: '🟦',
};

function formatTeamLabel(teamKey) {
  const glyph = TEAM_GLYPH[teamKey];
  return `${glyph}`;
}

function formatBallSummary(type, count) {
  let label = 'small';
  if (type === 'medium') label = 'medium';
  else if (type === 'big') label = 'big';
  else if (type === 'ultra') label = 'ultra';
  const qtyRaw = Number(count);
  const safeQty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? Math.round(qtyRaw) : 1;
  const unit = safeQty === 1 ? 'ball' : 'balls';
  return `${safeQty} ${label} ${unit}`;
}

const TEAM_IMPACT_COLOR = {
  [TEAM.RED]: 'rgba(255,110,140,1)',
  [TEAM.BLUE]: 'rgba(120,170,255,1)',
};

// Tile durability configuration
const TILE_MIN_HEALTH = 1;
const TILE_EDGE_MAX_HEALTH = 3;
const TILE_DARKEN_AMOUNT = 0.35; // additional darkness applied to the strongest tiles

const SHOCKWAVE_BASE_LIFE = 250;
const WIN_BANNER_DURATION_MS = 10000;

// Ball presets (small/medium/big/ultra)
const BALL_TYPES = {
  small: { radius: 8, speed: 5.0, bounces: 1, trail: 12, flipSize: 1 },
  medium: { radius: 12, speed: 5.0, bounces: 1, trail: 18, flipSize: 2 },
  big: { radius: 20, speed: 2.5, bounces: 1, trail: 22, flipSize: 3 }, // 3x3 footprint (9 tiles)
  ultra: { radius: 26, speed: 2.5, bounces: 1, trail: 22, flipSize: 5 }
};
const BALL_SPAWN_DURATION_MS = 500;
const BALL_SPAWN_FLASH_MS = 900;
const PARTICLE_BASE_SPEED = 150;
let currentBallType = 'small';

// Canvas setup
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
ctx.imageSmoothingEnabled = false;

const scoreboardEl = document.getElementById('scoreboard');
const scoreBadgeRed = scoreboardEl ? scoreboardEl.querySelector('.score-badge-red') : null;
const scoreBadgeBlue = scoreboardEl ? scoreboardEl.querySelector('.score-badge-blue') : null;
const scoreBadgeRedLabel = scoreBadgeRed ? scoreBadgeRed.querySelector('.score-badge-label') : null;
const scoreBadgeBlueLabel = scoreBadgeBlue ? scoreBadgeBlue.querySelector('.score-badge-label') : null;
const scoreDeltaRed = document.getElementById('score-delta-red');
const scoreDeltaBlue = document.getElementById('score-delta-blue');
const scoreBarRed = document.getElementById('score-red');
const scoreBarBlue = document.getElementById('score-blue');
const arenaFrame = document.getElementById('arena-frame');
function buildRosterDisplay(id) {
  const container = document.getElementById(id);
  if (!container) return null;
  return {
    container,
    value: container.querySelector('.score-badge-count-value') || null,
    caption: container.querySelector('.score-badge-count-caption') || null,
  };
}

const teamRosterDisplays = {
  red: buildRosterDisplay('team-count-red'),
  blue: buildRosterDisplay('team-count-blue'),
};
const teamRosterState = { red: 0, blue: 0 };

function installBadgeCleanup(badge, label) {
  if (badge) {
    badge.addEventListener('animationend', (event) => {
      if (event.animationName === 'badgePulseFilter') {
        badge.classList.remove('is-pulsing', 'gain', 'loss');
      }
    });
  }
  if (label) {
    label.addEventListener('animationend', (event) => {
      if (event.animationName === 'badgeLabelPulse') {
        label.classList.remove('is-pulsing');
      }
    });
  }
}

function installDeltaCleanup(el) {
  if (!el) return;
  el.addEventListener('animationend', (event) => {
    if (event.animationName === 'scoreDeltaPop') {
      el.hidden = true;
      el.classList.remove('is-active', 'score-delta--gain', 'score-delta--loss');
    }
  });
}

installBadgeCleanup(scoreBadgeRed, scoreBadgeRedLabel);
installBadgeCleanup(scoreBadgeBlue, scoreBadgeBlueLabel);
installDeltaCleanup(scoreDeltaRed);
installDeltaCleanup(scoreDeltaBlue);

function normalizeRosterCount(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.max(0, Math.round(numeric));
}

function updateTeamCounts(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  for (const [team, display] of Object.entries(teamRosterDisplays)) {
    const safeCount = normalizeRosterCount(snapshot[team]);
    teamRosterState[team] = safeCount;
    if (display && display.container) {
      const label = team === 'red' ? 'Red team' : 'Blue team';
      const noun = safeCount === 1 ? 'player' : 'players';
      const safeCountText = String(teamRosterState[team]);
      display.container.dataset.count = safeCountText;
      display.container.setAttribute('aria-label', `${label} - ${safeCountText} ${noun}`);
      if (display.value) display.value.textContent = safeCountText;
      if (display.caption) display.caption.textContent = noun;
    }
  }
  if (scoreboardEl) {
    const redCount = teamRosterState.red || 0;
    const blueCount = teamRosterState.blue || 0;
    let rosterLeader = 'tie';
    if (redCount > blueCount) rosterLeader = 'red';
    else if (blueCount > redCount) rosterLeader = 'blue';
    scoreboardEl.dataset.rosterLeader = rosterLeader;
  }
}

updateTeamCounts({ red: 0, blue: 0 });

function pulseScoreBadge(badge, label, change) {
  if (!badge || !label || change === 0) return;
  badge.classList.remove('gain', 'loss', 'is-pulsing');
  label.classList.remove('is-pulsing');
  const polarityClass = change > 0 ? 'gain' : 'loss';
  badge.classList.add(polarityClass);
  void badge.offsetWidth; // restart animation
  void label.offsetWidth;
  badge.classList.add('is-pulsing');
  label.classList.add('is-pulsing');
}

function showScoreDelta(el, change) {
  if (!el || change === 0) return;
  const polarityClass = change > 0 ? 'score-delta--gain' : 'score-delta--loss';
  el.classList.remove('score-delta--gain', 'score-delta--loss', 'is-active');
  el.hidden = false;
  el.textContent = `${change > 0 ? '+' : ''}${change}`;
  el.classList.add(polarityClass);
  void el.offsetWidth;
  el.classList.add('is-active');
}

function updateArenaLeading(leading) {
  if (!arenaFrame) return;
  arenaFrame.dataset.leading = leading;
}

// Grid state: 2D array of TEAM values
let grid;
let flash; // Flash overlay for tile-change highlights
const balls = [];
const particles = [];
const shockwaves = [];
const impactWarps = [];
const backgroundParticles = [];
let paused = false;
let winner = null; // TEAM.RED or TEAM.BLUE when someone wins
let winResetTimeoutId = null;
let suppressBridgeEvents = false;
let lastUpdateTime = performance.now();
let lastScoreSnapshot = null;

const MAX_PARTICLES = 420;
const PARTICLE_LIFETIME_MS = 420;

// External bridge configuration (TikTok gift relay)
const BRIDGE_BASE = 'http://127.0.0.1:9000';
const BRIDGE_ENDPOINT = `${BRIDGE_BASE}/next`;
const BRIDGE_RESET_ENDPOINT = `${BRIDGE_BASE}/reset`;
let bridgeOnline = false;

// Utilities
function randRange(min, max) { return Math.random() * (max - min) + min; }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function easeOutBack(t) {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}
function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}

function withAlpha(color, alpha) {
  const a = clamp(alpha, 0, 1);
  if (color.startsWith('#')) {
    const { r, g, b } = hexToRgb(color);
    return `rgba(${r},${g},${b},${a})`;
  }
  if (color.startsWith('rgba')) {
    return color.replace(/rgba\(([^,]+),([^,]+),([^,]+),[^)]+\)/, (_, r, g, b) => `rgba(${r},${g},${b},${a})`);
  }
  if (color.startsWith('rgb')) {
    return color.replace(/rgb\(([^,]+),([^,]+),([^,]+)\)/, (_, r, g, b) => `rgba(${r},${g},${b},${a})`);
  }
  return color;
}

function getTileMaxHealth(colIndex, totalCols) {
  if (totalCols <= 1) return TILE_EDGE_MAX_HEALTH;
  const maxDistance = (totalCols - 1) / 2;
  if (maxDistance <= 0) return TILE_EDGE_MAX_HEALTH;
  const distance = Math.min(colIndex, totalCols - 1 - colIndex);
  const normalized = clamp(distance / maxDistance, 0, 1);
  const range = TILE_EDGE_MAX_HEALTH - TILE_MIN_HEALTH;
  const raw = TILE_MIN_HEALTH + (1 - normalized) * range;
  return Math.round(clamp(raw, TILE_MIN_HEALTH, TILE_EDGE_MAX_HEALTH));
}

function computeStrengthFactor(maxHealth) {
  const range = TILE_EDGE_MAX_HEALTH - TILE_MIN_HEALTH;
  if (range <= 0) return 0;
  return clamp((maxHealth - TILE_MIN_HEALTH) / range, 0, 1);
}

function adjustHexBrightness(hex, brightness) {
  const { r, g, b } = hexToRgb(hex);
  const scale = clamp(brightness, 0, 1);
  const rr = Math.round(r * scale);
  const gg = Math.round(g * scale);
  const bb = Math.round(b * scale);
  return `rgb(${rr},${gg},${bb})`;
}

function getTileFillColor(tile) {
  if (!tile) return '#121528';
  const base = TEAM_COLOR[tile.team] || '#121528';
  const factor = tile.strengthFactor ?? 0;
  const darken = TILE_DARKEN_AMOUNT * factor;
  const currentHealth = tile.health ?? tile.maxHealth ?? TILE_MIN_HEALTH;
  const damageRatio = tile.maxHealth > 0
    ? clamp((tile.maxHealth - currentHealth) / tile.maxHealth, 0, 1)
    : 0;
  const brightnessBoost = damageRatio * 0.18;
  return adjustHexBrightness(base, 1 - darken + brightnessBoost);
}

function getTeamBaseColor(team) {
  return TEAM_COLOR[team] || '#121528';
}

function triggerShockwave(px, py, team, span = 1) {
  const intensity = Math.max(1, span);
  const scale = Math.max(0.6, intensity * 0.85);
  const life = SHOCKWAVE_BASE_LIFE + scale * 160;
  const startRadius = 6 + scale * 12;
  const endRadius = 70 + scale * 70;
  const lineWidth = 1.8 + scale * 1.9;
  shockwaves.push({
    x: px,
    y: py,
    team,
    age: 0,
    life,
    startRadius,
    endRadius,
    lineWidth,
  });
}

function triggerImpactWarp(px, py, team, magnitude = 1) {
  const clampedMag = Math.max(0.6, magnitude);
  const life = 320 + clampedMag * 180;
  const maxRadius = 110 + clampedMag * 70;
  const innerRadius = 18 + clampedMag * 10;
  impactWarps.push({
    x: px,
    y: py,
    team,
    age: 0,
    life,
    innerRadius,
    maxRadius,
  });
}

function spawnTileParticles(row, col, team, span = 1) {
  const centerX = (col + 0.5) * CELL_SIZE;
  const centerY = (row + 0.5) * CELL_SIZE;
  const color = hexToRgb(TEAM_COLOR[team] || '#ffffff');
  const brightness = 0.65 + Math.random() * 0.25;
  const intensity = Math.max(1, span);
  const hueShift = randRange(-8, 8);
  const rBright = clamp(Math.round(color.r * (0.9 + brightness) + 70), 0, 255);
  const gBright = clamp(Math.round(color.g * (0.9 + brightness) + 70 + hueShift), 0, 255);
  const bBright = clamp(Math.round(color.b * (0.9 + brightness) + 70 - hueShift), 0, 255);
  const count = Math.min(12, Math.round(4 + intensity * 2 + Math.random() * 2));

  for (let i = 0; i < count; i++) {
    const angle = randRange(0, Math.PI * 2);
    const speed = randRange(0.55, 1.05) * PARTICLE_BASE_SPEED * (0.7 + 0.2 * intensity);
    const spin = randRange(-2.2, 2.2);
    const drift = randRange(0.2, 0.6);
    const twinkle = randRange(0, Math.PI * 2);
    particles.push({
      x: centerX + randRange(-CELL_SIZE * 0.2, CELL_SIZE * 0.2),
      y: centerY + randRange(-CELL_SIZE * 0.2, CELL_SIZE * 0.2),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      baseSpeed: speed,
      angle,
      spin,
      drift,
      twinkle,
      r: rBright,
      g: gBright,
      b: bBright,
      size: randRange(1.4, 2.6) * (1 + 0.15 * (intensity - 1)),
      alpha: 0.75 + Math.random() * 0.2,
      life: PARTICLE_LIFETIME_MS * randRange(0.85, 1.2),
      age: 0,
    });
  }

  if (particles.length > MAX_PARTICLES) {
    particles.splice(0, particles.length - MAX_PARTICLES);
  }
}

function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.age += dt * 1000;
    if (p.age >= p.life) {
      particles.splice(i, 1);
      continue;
    }
    const lifeFrac = 1 - p.age / p.life;
    const targetSpeed = (p.baseSpeed || 0) * Math.pow(lifeFrac, 0.55);
    p.angle = (p.angle || 0) + (p.spin || 0) * dt;
    const targetVx = Math.cos(p.angle) * targetSpeed;
    const targetVy = Math.sin(p.angle) * targetSpeed;
    const lerpFactor = clamp(dt * 9, 0, 1);
    p.vx = lerp(p.vx, targetVx, lerpFactor);
    p.vy = lerp(p.vy, targetVy, lerpFactor);
    p.vy += 26 * dt * (p.drift || 0.4);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const twinkle = 0.75 + 0.25 * Math.sin((p.age / p.life) * 12 + (p.twinkle || 0));
    p.currentAlpha = Math.max(0, p.alpha * Math.pow(lifeFrac, 1.35) * twinkle);
    p.currentSize = p.size * (0.55 + 0.55 * lifeFrac);
  }
  if (particles.length > MAX_PARTICLES) {
    particles.splice(0, particles.length - MAX_PARTICLES);
  }
}

function initBackgroundParticles(count = 160) {
  backgroundParticles.length = 0;
  for (let i = 0; i < count; i++) {
    backgroundParticles.push({
      x: Math.random() * CANVAS_WIDTH,
      y: Math.random() * CANVAS_HEIGHT,
      baseX: Math.random() * CANVAS_WIDTH,
      baseY: Math.random() * CANVAS_HEIGHT,
      vx: randRange(-12, 12),
      vy: randRange(-6, 6),
      size: randRange(1.2, 2.4),
      alpha: randRange(0.05, 0.18),
      hueShift: randRange(-18, 18),
      drift: randRange(0.4, 1.2),
      teamBias: Math.random() > 0.5 ? TEAM.RED : TEAM.BLUE,
      noiseSeed: Math.random() * Math.PI * 2,
    });
  }
}

function updateBackgroundParticles(dt) {
  const time = performance.now() * 0.0012;
  for (const p of backgroundParticles) {
    const wave = Math.sin(time + p.noiseSeed) * 0.4 + Math.sin(time * 1.8 + p.noiseSeed * 1.3) * 0.3;
    p.x += (p.vx + wave * 8) * dt;
    p.y += (p.vy + wave * 4) * dt;
    p.x += (p.baseX - p.x) * dt * 0.04;
    p.y += (p.baseY - p.y) * dt * 0.04;

    if (p.x < -40) p.x = CANVAS_WIDTH + 40;
    else if (p.x > CANVAS_WIDTH + 40) p.x = -40;
    if (p.y < -40) p.y = CANVAS_HEIGHT + 40;
    else if (p.y > CANVAS_HEIGHT + 40) p.y = -40;
  }
}

function updateShockwaves(dt) {
  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const wave = shockwaves[i];
    wave.age += dt * 1000;
    if (wave.age >= wave.life) {
      shockwaves.splice(i, 1);
    }
  }
}

function updateImpactWarps(dt) {
  for (let i = impactWarps.length - 1; i >= 0; i--) {
    const warp = impactWarps[i];
    warp.age += dt * 1000;
    if (warp.age >= warp.life) {
      impactWarps.splice(i, 1);
    }
  }
}

function drawParticles() {
  if (particles.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of particles) {
    if (!p.currentAlpha) continue;
    ctx.globalAlpha = p.currentAlpha;
    ctx.fillStyle = `rgb(${p.r},${p.g},${p.b})`;
    const radius = p.currentSize || 1.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Spawn a ball
function spawnBall(team, type = currentBallType) {
  const preset = BALL_TYPES[type] || BALL_TYPES.medium;
  const born = performance.now();

  // Choose a random cell currently controlled by the team
  const cells = [];
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      if (grid[r][c].team === team) cells.push({ r, c });
    }
  }
  if (cells.length === 0) return; // No territory to spawn in
  const pick = cells[Math.floor(Math.random() * cells.length)];

  // Pick a position within that cell with a margin for the ball radius
  const minX = pick.c * CELL_SIZE + preset.radius + 1;
  const maxX = (pick.c + 1) * CELL_SIZE - preset.radius - 1;
  const minY = pick.r * CELL_SIZE + preset.radius + 1;
  const maxY = (pick.r + 1) * CELL_SIZE - preset.radius - 1;
  const x = clamp(randRange(minX, maxX), minX, maxX);
  const y = clamp(randRange(minY, maxY), minY, maxY);

  // Bias spawn direction toward diagonals to avoid shallow bounce loops
  const diagonalAngles = [
    Math.PI * 0.25,
    Math.PI * 0.75,
    Math.PI * 1.25,
    Math.PI * 1.75,
  ];
  const baseAngle = diagonalAngles[Math.floor(Math.random() * diagonalAngles.length)];
  const jitter = randRange(-Math.PI / 12, Math.PI / 12); // keep within ±15° of the diagonal
  const angle = (baseAngle + jitter + Math.PI * 2) % (Math.PI * 2);
  const dx = Math.cos(angle) * preset.speed;
  const dy = Math.sin(angle) * preset.speed;

  balls.push({
    team,
    type,
    x, y,
    dx, dy,
    r: preset.radius,
    bouncesLeft: preset.bounces,
    bouncesMax: preset.bounces,
    trail: [],
    trailMax: preset.trail,
    flipSize: preset.flipSize || 1,
    cellC: Math.floor(x / CELL_SIZE),
    cellR: Math.floor(y / CELL_SIZE),
    spawnedAt: born,
    spawnDuration: BALL_SPAWN_DURATION_MS,
  });
}

function wipeEnemyBalls(team) {
  const enemyTeam = team === TEAM.RED ? TEAM.BLUE : TEAM.RED;
  let removed = 0;
  for (let i = balls.length - 1; i >= 0; i--) {
    if (balls[i].team === enemyTeam) {
      balls.splice(i, 1);
      removed++;
    }
  }
  return removed;
}

function initGrid(rows, cols) {
  cancelWinResetTimer();
  suppressBridgeEvents = false;
  GRID_ROWS = Math.max(5, Math.min(100, Math.floor(rows)) || 20);
  GRID_COLS = Math.max(5, Math.min(100, Math.floor(cols)) || 20);
  CANVAS_WIDTH = GRID_COLS * CELL_SIZE;
  CANVAS_HEIGHT = GRID_ROWS * CELL_SIZE;
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  resetLeaderboardDisplay();
  grid = Array.from({ length: GRID_ROWS }, () =>
    Array.from({ length: GRID_COLS }, (_, c) => {
      const team = c < GRID_COLS / 2 ? TEAM.RED : TEAM.BLUE;
      const maxHealth = getTileMaxHealth(c, GRID_COLS);
      return {
        team,
        health: maxHealth,
        maxHealth,
        strengthFactor: computeStrengthFactor(maxHealth),
      };
    })
  );
  flash = Array.from({ length: GRID_ROWS }, () => Array(GRID_COLS).fill(0));
  balls.length = 0;
  particles.length = 0;
  winner = null;
  lastScoreSnapshot = null;
  paused = false;
  if (scoreboardEl) scoreboardEl.dataset.leading = 'tie';
  updateArenaLeading('tie');
}

// Input: R/B spawn, 1/2/3/4 choose size
window.addEventListener('keydown', (e) => {
  if (e.key === 'r' || e.key === 'R') {
    if (!paused && !winner) spawnBall(TEAM.RED);
  } else if (e.key === 'b' || e.key === 'B') {
    if (!paused && !winner) spawnBall(TEAM.BLUE);
  } else if (e.key === '1') {
    currentBallType = 'small';
  } else if (e.key === '2') {
    currentBallType = 'medium';
  } else if (e.key === '3') {
    currentBallType = 'big';
  } else if (e.key === '4') {
    currentBallType = 'ultra';
  }
});

// Buttons and modal wiring
const btnPause = document.getElementById('btn-pause');
const btnReset = document.getElementById('btn-reset');
const btnSettings = document.getElementById('btn-settings');
const banner = document.getElementById('banner');
const modal = document.getElementById('settings-modal');
const backdrop = document.getElementById('modal-backdrop');
const modalApply = document.getElementById('modal-apply');
const modalCancel = document.getElementById('modal-cancel');
const inputRows = document.getElementById('rows');
const inputCols = document.getElementById('cols');
const leaderDisplays = {
  red: {
    card: document.getElementById('leader-red'),
    name: document.getElementById('leader-red-name'),
    value: document.getElementById('leader-red-value'),
  },
  blue: {
    card: document.getElementById('leader-blue'),
    name: document.getElementById('leader-blue-name'),
    value: document.getElementById('leader-blue-value'),
  }
};
const leaderboardState = { red: null, blue: null };
const instructionLikeEl = document.getElementById('instruction-like');
let likeInstructionThreshold = 25;

function updateInstructions() {
  if (!instructionLikeEl) return;
  instructionLikeEl.textContent = `❤️ Tap like ${likeInstructionThreshold}× to drop a free small ball for your team.`;
}
updateInstructions();

function cancelWinResetTimer() {
  if (winResetTimeoutId != null) {
    clearTimeout(winResetTimeoutId);
    winResetTimeoutId = null;
  }
}

function restartAfterWin() {
  winResetTimeoutId = null;
  if (!winner) return;
  initGrid(GRID_ROWS, GRID_COLS);
  setBanner('');
  updatePauseButton();
  resetBridgeStats();
}

function setBanner(text, team = null) {
  if (!banner) return;
  if (!text) {
    banner.hidden = true;
    banner.textContent = '';
    delete banner.dataset.team;
    return;
  }
  banner.textContent = text;
  banner.hidden = false;
  if (team === TEAM.RED) banner.dataset.team = 'red';
  else if (team === TEAM.BLUE) banner.dataset.team = 'blue';
  else if (team === TEAM.NEUTRAL) banner.dataset.team = 'neutral';
  else delete banner.dataset.team;
}
function updatePauseButton() {
  if (!btnPause) return;
  btnPause.textContent = paused ? 'Resume' : 'Pause';
}
function openSettings() {
  inputRows.value = GRID_ROWS;
  inputCols.value = GRID_COLS;
  modal.hidden = false;
  backdrop.hidden = false;
}
function closeSettings() {
  modal.hidden = true;
  backdrop.hidden = true;
}
function applySettings() {
  const r = parseInt(inputRows.value, 10);
  const c = parseInt(inputCols.value, 10);
  initGrid(r, c);
  setBanner('');
  updatePauseButton();
  closeSettings();
  resetBridgeStats();
}
if (btnPause) {
  btnPause.addEventListener('click', () => {
    if (!winner) {
      paused = !paused;
      updatePauseButton();
      setBanner(paused ? 'Paused' : '', paused ? TEAM.NEUTRAL : null);
    }
  });
}
if (btnReset) {
  btnReset.addEventListener('click', () => {
    initGrid(GRID_ROWS, GRID_COLS);
    setBanner('');
    updatePauseButton();
    resetBridgeStats();
  });
}
if (btnSettings) {
  btnSettings.addEventListener('click', () => openSettings());
}
modalApply.addEventListener('click', applySettings);
modalCancel.addEventListener('click', closeSettings);

async function pollBridge() {
  if (winner || suppressBridgeEvents) {
    setTimeout(pollBridge, bridgeOnline ? 120 : 800);
    return;
  }
  try {
    const res = await fetch(`${BRIDGE_ENDPOINT}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Bridge HTTP ${res.status}`);
    const payload = await res.json();
    if (payload && payload.type !== 'heartbeat') {
      console.log('[bridge]', payload);
    }
    handleBridgeMessage(payload);
    bridgeOnline = true;
  } catch (err) {
    if (bridgeOnline) console.warn('Lost bridge connection:', err);
    bridgeOnline = false;
  } finally {
    setTimeout(pollBridge, bridgeOnline ? 120 : 800);
  }
}

function drawBackgroundParticles() {
  if (backgroundParticles.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const time = performance.now() * 0.0026;
  for (const p of backgroundParticles) {
    const pulse = 0.5 + 0.5 * Math.sin(time + p.noiseSeed * 2.2);
    const teamColor = TEAM_IMPACT_COLOR[p.teamBias] || 'rgba(120,160,255,1)';
    ctx.globalAlpha = clamp(p.alpha * (0.6 + pulse * 0.8), 0, 0.35);
    ctx.fillStyle = teamColor;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (0.8 + pulse * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawShockwaves() {
  if (shockwaves.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const wave of shockwaves) {
    const t = clamp(wave.age / wave.life, 0, 1);
    const radius = lerp(wave.startRadius, wave.endRadius, t);
    const alpha = Math.max(0, 0.35 * (1 - t)) * (wave.team === TEAM.NEUTRAL ? 0.8 : 1);
    if (alpha <= 0.01) continue;
    ctx.lineWidth = Math.max(0.8, wave.lineWidth * (1 - t * 0.6));
    const baseColor = TEAM_SHOCK_COLOR[wave.team] || 'rgba(255,255,255,1)';
    ctx.strokeStyle = withAlpha(baseColor, alpha);
    ctx.beginPath();
    ctx.arc(wave.x, wave.y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawImpactWarps() {
  if (impactWarps.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const warp of impactWarps) {
    const t = clamp(warp.age / warp.life, 0, 1);
    const ease = 1 - Math.pow(1 - t, 2.4);
    const radius = lerp(warp.innerRadius, warp.maxRadius, ease);
    const color = TEAM_IMPACT_COLOR[warp.team] || 'rgba(255,255,255,1)';
    const inner = radius * 0.25;
    const mid = radius * 0.65;
    const grad = ctx.createRadialGradient(warp.x, warp.y, 0, warp.x, warp.y, radius);
    grad.addColorStop(0, withAlpha(color, clamp(0.55 * (1 - t * 0.6), 0, 0.9)));
    grad.addColorStop(clamp(inner / radius, 0, 0.6), withAlpha(color, clamp(0.35 * (1 - t * 0.7), 0, 0.6)));
    grad.addColorStop(clamp(mid / radius, 0, 0.95), withAlpha(color, clamp(0.12 * (1 - t), 0, 0.25)));
    grad.addColorStop(1, 'rgba(0,0,0,0)');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(warp.x, warp.y, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalCompositeOperation = 'screen';
    ctx.lineWidth = Math.max(0.8, 3.2 * (1 - t));
    ctx.strokeStyle = withAlpha(color, 0.22 * (1 - t));
    ctx.beginPath();
    ctx.arc(warp.x, warp.y, radius * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
  }
  ctx.restore();
}

function handleBridgeMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'heartbeat') return;
  if (winner || suppressBridgeEvents) return;
  if (msg.roster) updateTeamCounts(msg.roster);

  if (msg.type === 'spawn') {
    const teamName = (msg.team || '').toLowerCase();
    const teamKey = teamName === 'blue' ? TEAM.BLUE : TEAM.RED;
    const requestedBallType = typeof msg.ballType === 'string' ? msg.ballType : null;
    const ballType = BALL_TYPES[requestedBallType] ? requestedBallType : 'small';
    const countRaw = Number(msg.count);
    const count = Number.isFinite(countRaw) ? Math.max(0, Math.round(countRaw)) : 0;
    if (count > 0) {
      for (let i = 0; i < count; i++) {
        spawnBall(teamKey, ballType);
      }
    }

    let powerSummary = '';
    if (msg.power && msg.power.type === 'enemy-wipe') {
      const removed = wipeEnemyBalls(teamKey);
      powerSummary = removed > 0 ? `Wiped ${removed} enemy ball${removed === 1 ? '' : 's'}!` : 'Enemy balls already cleared!';
    }

    const teamTag = formatTeamLabel(teamKey);
    const userDisplayRaw = msg.user != null ? String(msg.user) : '';
    const userDisplay = userDisplayRaw.trim() || 'Someone';
    const headerLine = `${teamTag} ${userDisplay}`;
    const defaultSummary = count > 0 ? formatBallSummary(ballType, count) : '';
    let shout = '';

    if (msg.like) {
      const likeThresholdRaw = msg.like.threshold;
      const likeThreshold = likeThresholdRaw != null ? Math.max(1, Number(likeThresholdRaw)) : 25;
      if (!Number.isNaN(likeThreshold) && likeThreshold !== likeInstructionThreshold) {
        likeInstructionThreshold = likeThreshold;
        updateInstructions();
      }
      if (!shout && count > 0) {
        shout = `${headerLine}\nDropped ${defaultSummary}!`;
      }
    }

    if (msg.gift && msg.gift.name) {
      const giftName = msg.gift.name;
      if (powerSummary) {
        shout = `${headerLine}\nSent ${giftName} — ${powerSummary}`;
      } else if (count > 0) {
        shout = `${headerLine}\nSent ${giftName} — dropping ${defaultSummary}!`;
      } else {
        shout = `${headerLine}\nSent ${giftName}!`;
      }
    }

    if (!shout && powerSummary) {
      shout = `${headerLine}\n${powerSummary}`;
    }

    if (shout) {
      setBanner(shout, teamKey);
      setTimeout(() => { if (!winner && !paused) setBanner(''); }, 1800);
    }
    if (msg.leaderboard) updateLeaderboard(msg.leaderboard);
  }
}

function renderLeaderboardEntry(team, entry) {
  leaderboardState[team] = entry;
  const display = leaderDisplays[team];
  if (!display) return;
  const { card, name, value } = display;
  const hasEntry = entry && entry.user;
  const leaderId = hasEntry ? String(entry.user) : '';
  if (card) {
    const previousId = card.dataset.leaderId || '';
    card.dataset.empty = hasEntry ? 'false' : 'true';
    card.dataset.leaderId = leaderId;
    card.classList.toggle('has-leader', Boolean(hasEntry));
    if (hasEntry && leaderId !== previousId) {
      card.classList.add('is-changing');
      setTimeout(() => card.classList.remove('is-changing'), 600);
    }
  }
  if (name) name.textContent = hasEntry ? entry.user : '—';
  if (value) {
    if (hasEntry && entry.value != null) {
      const amount = Number(entry.value);
      const formatted = Number.isFinite(amount) ? amount.toLocaleString() : String(entry.value);
      value.textContent = `${formatted} total`;
    } else {
      value.textContent = '';
    }
  }
}

function updateLeaderboard(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  for (const team of Object.keys(leaderDisplays)) {
    const entry = snapshot[team] ?? null;
    renderLeaderboardEntry(team, entry);
  }
}

function resetLeaderboardDisplay() {
  updateLeaderboard({ red: null, blue: null });
  updateTeamCounts({ red: 0, blue: 0 });
}

async function resetBridgeStats() {
  try {
    await fetch(BRIDGE_RESET_ENDPOINT, { method: 'POST', cache: 'no-store' });
  } catch (err) {
    if (bridgeOnline) console.warn('Failed to reset bridge stats:', err);
  } finally {
    updateTeamCounts({ red: 0, blue: 0 });
  }
}

function startWinSequence(team) {
  suppressBridgeEvents = true;
  winner = team;
  paused = true;
  const glyph = formatTeamLabel(team);
  const teamName = team === TEAM.RED ? 'Red Team' : 'Blue Team';
  const seconds = Math.round(WIN_BANNER_DURATION_MS / 1000);
  const restartLine = seconds > 0 ? `Restarting in ${seconds}s…` : 'Restarting…';
  const message = `${glyph ? `${glyph} ` : ''}${teamName} Wins!\n${restartLine}`;
  setBanner(message, team);
  updatePauseButton();
  cancelWinResetTimer();
  if (WIN_BANNER_DURATION_MS > 0) {
    winResetTimeoutId = setTimeout(restartAfterWin, WIN_BANNER_DURATION_MS);
  } else {
    restartAfterWin();
  }
}

// Simulation step
function update() {
  const nowTime = performance.now();
  let dt = (nowTime - lastUpdateTime) / 1000;
  lastUpdateTime = nowTime;
  if (!Number.isFinite(dt) || dt <= 0) dt = 0.016;
  dt = Math.min(0.08, dt);

  if (paused || winner) return;
  // Fade flashes
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      if (flash[r][c] > 0) flash[r][c] = Math.max(0, flash[r][c] - dt * 2.6);
    }
  }

  // Update balls
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i];
    if (b.bouncesLeft <= 0) { balls.splice(i, 1); continue; }

    // Trail
    b.trail.push({ x: b.x, y: b.y });
    if (b.trail.length > b.trailMax) b.trail.shift();

    // To avoid tunneling, move in small steps
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b.dx), Math.abs(b.dy)) / 2));
    const stepX = b.dx / steps;
    const stepY = b.dy / steps;
    let bouncedThisFrame = false; // used only for lifetime/logic (no speed change)

    for (let s = 0; s < steps; s++) {
      if (b.bouncesLeft <= 0) break;

      let nx = b.x + stepX;
      let ny = b.y + stepY;

      // Border collision: reflect without consuming a bounce
      if (nx - b.r < 0) { nx = b.r; b.dx = Math.abs(b.dx); bouncedThisFrame = true; }
      else if (nx + b.r > CANVAS_WIDTH) { nx = CANVAS_WIDTH - b.r; b.dx = -Math.abs(b.dx); bouncedThisFrame = true; }
      if (ny - b.r < 0) { ny = b.r; b.dy = Math.abs(b.dy); bouncedThisFrame = true; }
      else if (ny + b.r > CANVAS_HEIGHT) { ny = CANVAS_HEIGHT - b.r; b.dy = -Math.abs(b.dy); bouncedThisFrame = true; }

      const prevC = b.cellC;
      const prevR = b.cellR;
      const newC = clamp(Math.floor(nx / CELL_SIZE), 0, GRID_COLS - 1);
      const newR = clamp(Math.floor(ny / CELL_SIZE), 0, GRID_ROWS - 1);

      // When crossing into a new cell, only bounce if it's an opposite color cell
      if (newC !== prevC || newR !== prevR) {
        const tile = grid[newR][newC];
        const cellTeam = tile ? tile.team : null;
        if (cellTeam !== b.team) {
          // Flip the cell (and possibly neighbors), then reflect as a bounce
          flipCell(newR, newC, b.team, b.flipSize);

          // Reflect based on which axis changed
          if (newC !== prevC && newR !== prevR) {
            // Diagonal crossing: reflect dominant axis
            if (Math.abs(b.dx) > Math.abs(b.dy)) {
              b.dx = -b.dx; nx = b.x; // step back on x
            } else {
              b.dy = -b.dy; ny = b.y; // step back on y
            }
          } else if (newC !== prevC) {
            b.dx = -b.dx; nx = b.x;
          } else if (newR !== prevR) {
            b.dy = -b.dy; ny = b.y;
          }

          b.bouncesLeft--;
          bouncedThisFrame = true;
        }
      }

      b.x = nx; b.y = ny;
      b.cellC = clamp(Math.floor(b.x / CELL_SIZE), 0, GRID_COLS - 1);
      b.cellR = clamp(Math.floor(b.y / CELL_SIZE), 0, GRID_ROWS - 1);

      if (b.bouncesLeft <= 0) break;
    }

    // Keep velocity magnitude constant; no speed changes after bounce
  }

  updateParticles(dt);
  updateShockwaves(dt);
  updateImpactWarps(dt);
  updateBackgroundParticles(dt);
}

function flipCell(r, c, team, size = 1) {
  const span = Math.max(1, size | 0);
  const half = Math.floor(span / 2);
  const centerRow = clamp(r, 0, GRID_ROWS - 1);
  const centerCol = clamp(c, 0, GRID_COLS - 1);
  const startRow = centerRow - half;
  const startCol = centerCol - half;
  const strength = 0.8 + 0.3 * (span - 1);
  const processed = new Set();
  let flippedAny = false;

  for (let dr = 0; dr < span; dr++) {
    for (let dc = 0; dc < span; dc++) {
      const rr = clamp(startRow + dr, 0, GRID_ROWS - 1);
      const cc = clamp(startCol + dc, 0, GRID_COLS - 1);
      const key = rr * GRID_COLS + cc;
      if (processed.has(key)) continue;
      processed.add(key);

      const tile = grid[rr][cc];
      if (!tile || tile.team === team) continue;

      const maxHealth = tile.maxHealth ?? TILE_MIN_HEALTH;
      const currentHealth = clamp(tile.health ?? maxHealth, 0, maxHealth);
      const newHealth = Math.max(0, currentHealth - 1);
      tile.health = newHealth;
      if (newHealth <= 0) {
        tile.team = team;
        tile.health = maxHealth;
        flash[rr][cc] = 1.0;
        spawnTileParticles(rr, cc, team, strength);
        flippedAny = true;
      } else {
        flash[rr][cc] = Math.max(flash[rr][cc], 0.35);
      }
    }
  }

  if (flippedAny) {
    const px = (centerCol + 0.5) * CELL_SIZE;
    const py = (centerRow + 0.5) * CELL_SIZE;
    triggerShockwave(px, py, team, span);
    if (span >= 3) {
      triggerImpactWarp(px, py, team, span);
    }
  }
}

// Rendering
function drawGrid() {
  // Fill background (grid behind lines)
  ctx.fillStyle = '#121528';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  const pulseTime = performance.now() * 0.0016;

  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const tile = grid[r][c];
      const team = tile.team;
      ctx.fillStyle = getTileFillColor(tile);
      const x = c * CELL_SIZE;
      const y = r * CELL_SIZE;
      ctx.fillRect(x, y, CELL_SIZE, CELL_SIZE);

      const glow = flash[r][c];
      if (glow > 0) {
        ctx.fillStyle = `rgba(255,255,255,${0.55 * glow})`;
        ctx.fillRect(x, y, CELL_SIZE, CELL_SIZE);
      }
    }
  }

  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let c = 1; c < GRID_COLS; c++) {
    const x = Math.floor(c * CELL_SIZE) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_HEIGHT);
  }
  for (let r = 1; r < GRID_ROWS; r++) {
    const y = Math.floor(r * CELL_SIZE) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
  }
  ctx.stroke();
}

function drawBalls() {
  const timestamp = performance.now();
  const now = timestamp / 1000;
  for (const b of balls) {
    const type = b.type || 'small';
    const isUltra = type === 'ultra';
    const isBig = type === 'big' || isUltra;
    const { r, g, b: bb } = hexToRgb(TEAM_COLOR[b.team]);
    let rdraw = b.r;

    const spawnElapsed = timestamp - (b.spawnedAt || timestamp);
    const spawnDuration = b.spawnDuration || BALL_SPAWN_DURATION_MS;
    const spawnProgress = clamp(Math.max(0, spawnElapsed) / Math.max(1, spawnDuration), 0, 1);
    let spawnScale = 1;
    if (spawnProgress < 1) {
      const eased = easeOutBack(spawnProgress);
      const overshoot = isUltra ? 0.5 : type === 'big' ? 0.42 : type === 'medium' ? 0.35 : 0.28;
      const baseScale = clamp(0.18 + eased * (1 + overshoot), 0.18, 1.6);
      const bounceFactor = isUltra ? 0.28 : type === 'big' ? 0.26 : type === 'medium' ? 0.22 : 0.18;
      const bounce = 1 + bounceFactor * Math.sin(spawnProgress * Math.PI * 1.2);
      spawnScale = baseScale * bounce;
    }
    rdraw *= spawnScale;

    const spawnGlow = Math.pow(1 - clamp(spawnElapsed / BALL_SPAWN_FLASH_MS, 0, 1), 1.4);
    const trailBoost = isBig ? 0.35 : type === 'medium' ? 0.18 : 0;
    const accentBoost = isBig ? 0.45 : type === 'medium' ? 0.22 : 0;

    // Trail (glow with guaranteed visibility)
    if (b.trail.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const invTrail = 1 / b.trail.length;
      for (let i = 0; i < b.trail.length; i++) {
        const p = b.trail[i];
        const fade = (i + 1) * invTrail; // ensures the oldest sample still has some weight
        const alphaBase = 0.18 + fade * 0.55;
        const alpha = Math.min(alphaBase * (1 + trailBoost + spawnGlow * 0.6), 0.95);
        const radius = lerp(Math.max(2, rdraw * 0.35), rdraw * 0.95, fade * (1 + accentBoost * 0.5));
        ctx.globalAlpha = Math.min(alpha, 0.9);
        ctx.fillStyle = `rgba(${r},${g},${bb},1)`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Ball glow (additive)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // Subtle pulse to glow radius
    const pulse = 1 + 0.08 * Math.sin(now * 6 + (b.x + b.y) * 0.02);
    const outer = rdraw * (2.8 + accentBoost * 1.2) * pulse;
    const inner = rdraw * (1.6 + accentBoost * 0.5) * pulse;

    // Outer glow
    let grad = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, outer);
    grad.addColorStop(0, `rgba(${r},${g},${bb},${(0.28 + accentBoost * 0.4 + spawnGlow * 0.55)})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(b.x, b.y, outer, 0, Math.PI * 2);
    ctx.fill();

    // Inner glow
    grad = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, inner);
    grad.addColorStop(0, `rgba(${r},${g},${bb},${0.35 + accentBoost * 0.3 + spawnGlow * 0.35})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(b.x, b.y, inner, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (spawnGlow > 0.01) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const flashRadius = rdraw * (1.6 + spawnGlow * 1.6);
      const flash = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, flashRadius);
      flash.addColorStop(0, `rgba(255,255,255,${0.75 * spawnGlow})`);
      flash.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = flash;
      ctx.beginPath();
      ctx.arc(b.x, b.y, flashRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Core with highlight
    const lightX = b.x - rdraw * 0.3;
    const lightY = b.y - rdraw * 0.3;
    const g2 = ctx.createRadialGradient(lightX, lightY, rdraw * 0.08, b.x, b.y, rdraw);
    g2.addColorStop(0, 'rgba(255,255,255,0.92)');
    g2.addColorStop(0.24, 'rgba(255,255,255,0.62)');
    g2.addColorStop(0.6, `rgba(${r},${g},${bb},0.96)`);
    g2.addColorStop(1, `rgba(${r},${g},${bb},1)`);
    ctx.save();
    ctx.shadowColor = `rgba(4, 6, 18, ${0.65 + accentBoost * 0.2})`;
    ctx.shadowBlur = clamp(rdraw * 0.9, 4, 18);
    ctx.shadowOffsetY = clamp(rdraw * 0.35, 2, 12);
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(b.x, b.y, rdraw, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Accent rim and crisp outline for readability
    const rimWidth = clamp(rdraw * 0.18, 1.3, 3.2);
    const baseOutlineWidth = clamp(rdraw * 0.32, 1.8, 4.6);
    const rimRadius = Math.max(0.4, rdraw - rimWidth * 0.45);

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(8, 10, 22, ${0.8 + spawnGlow * 0.15})`;
    ctx.lineWidth = baseOutlineWidth;
    ctx.beginPath();
    ctx.arc(b.x, b.y, Math.max(0.5, rimRadius), 0, Math.PI * 2);
    ctx.stroke();

    const rimAlpha = clamp(0.86 + spawnGlow * 0.08, 0.86, 0.96);
    const rimColor = b.team === TEAM.RED ? `rgba(255, 210, 232, ${rimAlpha})` : `rgba(190, 220, 255, ${rimAlpha})`;
    ctx.strokeStyle = rimColor;
    ctx.lineWidth = rimWidth;
    ctx.beginPath();
    ctx.arc(b.x, b.y, rimRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    if (type === 'medium' || isBig) {
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const pulseFreq = isUltra ? 14 : type === 'big' ? 12 : 9;
      const ringPulse = 1 + spawnGlow * 0.6 + 0.18 * Math.sin(now * pulseFreq + b.x * 0.01);
      const ringRadius = rdraw * (isUltra ? 3.0 : type === 'big' ? 2.4 : 1.9) * ringPulse;
      ctx.lineWidth = isUltra ? 3.8 : type === 'big' ? 3.2 : 2.2;
      const ringAlpha = isBig
        ? Math.min(1, 0.5 + accentBoost + spawnGlow * 0.75)
        : Math.min(1, 0.35 + accentBoost + spawnGlow * 0.6);
      ctx.strokeStyle = isUltra
        ? `rgba(255,240,180,${ringAlpha})`
        : type === 'big'
          ? `rgba(190,125,255,${ringAlpha})`
          : `rgba(255,220,130,${ringAlpha})`;
      ctx.setLineDash(isBig ? [5, 6] : [6, 10]);
      ctx.lineDashOffset = (now * 80) % (isBig ? 10 : 16);
      ctx.beginPath();
      ctx.arc(b.x, b.y, ringRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (isBig) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const crossAlpha = 0.35 + spawnGlow * 0.4;
      ctx.strokeStyle = isUltra ? `rgba(255,240,200,${crossAlpha})` : `rgba(255,255,255,${crossAlpha})`;
      ctx.lineWidth = isUltra ? 2.1 : 1.6;
      const crossRadius = rdraw * (isUltra ? 0.9 : 0.8);
      ctx.beginPath();
      ctx.moveTo(b.x - crossRadius, b.y);
      ctx.lineTo(b.x + crossRadius, b.y);
      ctx.moveTo(b.x, b.y - crossRadius);
      ctx.lineTo(b.x, b.y + crossRadius);
      ctx.stroke();
      ctx.restore();
    }

    // Outline fading for natural disappearance
  }
}

// Win + Score
function checkWin() {
  let red = 0, blue = 0;
  const total = GRID_ROWS * GRID_COLS;
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const team = grid[r][c].team;
      if (team === TEAM.RED) red++;
      else if (team === TEAM.BLUE) blue++;
    }
  }
  if (red === total) return TEAM.RED;
  if (blue === total) return TEAM.BLUE;
  return null;
}

function computeScore() {
  let red = 0, blue = 0;
  for (let r = 0; r < GRID_ROWS; r++) {
    for (let c = 0; c < GRID_COLS; c++) {
      const team = grid[r][c].team;
      if (team === TEAM.RED) red++;
      else if (team === TEAM.BLUE) blue++;
    }
  }
  const totalControlled = red + blue;
  const redFrac = totalControlled > 0 ? red / totalControlled : 0.5;
  const blueFrac = 1 - redFrac;
  const redPct = Math.round(redFrac * 100);
  const bluePct = 100 - redPct; // ensure strictly complementary
  return { red, blue, redFrac, blueFrac, redPct, bluePct };
}

function updateHUD() {
  const stats = computeScore();
  const { redPct, bluePct, redFrac, blueFrac, red, blue } = stats;
  if (scoreBarRed) scoreBarRed.style.width = `${(redFrac * 100).toFixed(2)}%`;
  if (scoreBarBlue) scoreBarBlue.style.width = `${(blueFrac * 100).toFixed(2)}%`;

  let leading = 'tie';
  if (redPct > bluePct) leading = 'red';
  else if (bluePct > redPct) leading = 'blue';
  if (scoreboardEl) {
    scoreboardEl.dataset.leading = leading;
  }
  updateArenaLeading(leading);

  if (lastScoreSnapshot) {
    const redChange = red - lastScoreSnapshot.red;
    const blueChange = blue - lastScoreSnapshot.blue;
    if (redChange !== 0) {
      pulseScoreBadge(scoreBadgeRed, scoreBadgeRedLabel, redChange);
      showScoreDelta(scoreDeltaRed, redChange);
    }
    if (blueChange !== 0) {
      pulseScoreBadge(scoreBadgeBlue, scoreBadgeBlueLabel, blueChange);
      showScoreDelta(scoreDeltaBlue, blueChange);
    }
  }

  lastScoreSnapshot = { red, blue };
}

// Main loop
function frame() {
  update();
  if (!winner) {
    const w = checkWin();
    if (w) {
      startWinSequence(w);
    }
  }
  drawGrid();
  drawBackgroundParticles();
  drawImpactWarps();
  drawShockwaves();
  drawParticles();
  drawBalls();
  updateHUD();
  requestAnimationFrame(frame);
}
// Initialize and start
initGrid(GRID_ROWS, GRID_COLS);
initBackgroundParticles();
updatePauseButton();
pollBridge();
requestAnimationFrame(frame);
