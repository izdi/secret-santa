/* Interactive 3D festive gift-unwrapping experience (Three.js WebGL + CSS 3D fallback).
   Loaded lazily by app.js only on the gift-opening page (/g/:id/gift/:token).
   Zero external textures or audio files: all wrapping paper PBR maps, gift tags,
   volumetric glow sprites, and holiday chime sounds are generated procedurally. */

const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

export const WRAP_THEMES = Object.freeze({
  crimson: {
    id: 'crimson',
    label: 'Crimson & Gold',
    paperA: '#c42733',
    paperB: '#8e1420',
    pattern: 'rgba(255, 224, 146, 0.28)',
    stripe: 'rgba(255, 214, 118, 0.14)',
    ribbon: '#e8b339',
    ribbonStitch: '#fff2be',
    ribbonMetal: 0.52,
    ribbonRough: 0.24,
    lining: '#fff7e6',
    glow: '#ffd26a',
    confetti: ['#e8b339', '#c42733', '#1f7a44', '#fff6dc', '#f78c8c', '#ffe38f'],
    swatchBg: 'linear-gradient(135deg, #c42733 0%, #8e1420 100%)',
    swatchRibbon: '#e8b339',
  },
  emerald: {
    id: 'emerald',
    label: 'Pine & Gold',
    paperA: '#227545',
    paperB: '#124829',
    pattern: 'rgba(255, 224, 146, 0.26)',
    stripe: 'rgba(255, 224, 146, 0.12)',
    ribbon: '#c92635',
    ribbonStitch: '#ffd97d',
    ribbonMetal: 0.34,
    ribbonRough: 0.28,
    lining: '#fcf8ec',
    glow: '#ffdf85',
    confetti: ['#c92635', '#e8b339', '#258a4f', '#ffffff', '#ffd97d', '#ff8b94'],
    swatchBg: 'linear-gradient(135deg, #227545 0%, #124829 100%)',
    swatchRibbon: '#c92635',
  },
  midnight: {
    id: 'midnight',
    label: 'Midnight Star',
    paperA: '#1d3c73',
    paperB: '#0e1d3d',
    pattern: 'rgba(255, 238, 185, 0.34)',
    stripe: 'rgba(180, 214, 255, 0.14)',
    ribbon: '#edd498',
    ribbonStitch: '#ffffff',
    ribbonMetal: 0.62,
    ribbonRough: 0.2,
    lining: '#f2f7ff',
    glow: '#ffeaa8',
    confetti: ['#edd498', '#89c2ff', '#ffffff', '#ffd26a', '#c92635', '#a5d8ff'],
    swatchBg: 'linear-gradient(135deg, #1d3c73 0%, #0e1d3d 100%)',
    swatchRibbon: '#edd498',
  },
  gold: {
    id: 'gold',
    label: 'Golden Frost',
    paperA: '#eab94f',
    paperB: '#b9821f',
    pattern: 'rgba(255, 252, 235, 0.34)',
    stripe: 'rgba(255, 248, 214, 0.18)',
    ribbon: '#a61c28',
    ribbonStitch: '#ffe08a',
    ribbonMetal: 0.32,
    ribbonRough: 0.26,
    lining: '#fffaf0',
    glow: '#ffe699',
    confetti: ['#a61c28', '#ffd26a', '#ffffff', '#227545', '#fff2c2', '#f25c66'],
    swatchBg: 'linear-gradient(135deg, #eab94f 0%, #b9821f 100%)',
    swatchRibbon: '#a61c28',
  },
});

export function getWrapTheme(style) {
  return WRAP_THEMES[style] || WRAP_THEMES.crimson;
}

// ---------------------------------------------------------------------------
// Easing helpers
// ---------------------------------------------------------------------------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutQuart = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
};
const easeOutBack = (t, s = 1.45) => {
  const x = clamp01(t) - 1;
  return 1 + (s + 1) * x * x * x + s * x * x;
};
const easeOutQuint = (t) => 1 - Math.pow(1 - clamp01(t), 5);

// ---------------------------------------------------------------------------
// Pure Web Audio festive sound effects (no external audio assets)
// ---------------------------------------------------------------------------
class FestiveAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  ensureContext() {
    if (this.muted) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AC();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq, startOffset, duration, gainPeak = 0.08, type = 'triangle') {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playNoiseBurst(startOffset, duration, freq = 2400, gainPeak = 0.035) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = 1.4;
    const gain = ctx.createGain();
    const now = ctx.currentTime + startOffset;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  /** Soft silk untie + twinkling celesta arpeggio */
  playRibbonUntie() {
    if (this.muted) return;
    this.playNoiseBurst(0, 0.32, 3200, 0.028);
    const notes = [523.25, 659.25, 783.99, 987.77, 1174.66]; // C5 E5 G5 B5 D6
    notes.forEach((f, i) => {
      this.playTone(f, i * 0.075, 0.55, 0.055, 'sine');
      this.playTone(f * 2, i * 0.075, 0.32, 0.018, 'triangle');
    });
  }

  /** Warm anticipation tremble + celebratory Christmas chime fanfare */
  playUnboxFanfare() {
    if (this.muted) return;
    // Soft pop when lid lifts
    this.playTone(196, 0.28, 0.14, 0.07, 'sine');
    this.playNoiseBurst(0.28, 0.22, 1800, 0.045);
    // Joyful sparkling major-9th glockenspiel cascade
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98, 2093.0];
    chord.forEach((f, i) => {
      const t = 0.32 + i * 0.065;
      this.playTone(f, t, 1.05, 0.065, 'sine');
      this.playTone(f * 2, t + 0.01, 0.5, 0.02, 'triangle');
    });
    // Warm bass chime pad
    this.playTone(261.63, 0.34, 1.4, 0.05, 'triangle');
    this.playTone(392.0, 0.38, 1.3, 0.04, 'triangle');
  }

  destroy() {
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Procedural Canvas Textures
// ---------------------------------------------------------------------------
function drawSnowflake(ctx, x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -r);
    ctx.moveTo(0, -r * 0.52);
    ctx.lineTo(-r * 0.26, -r * 0.76);
    ctx.moveTo(0, -r * 0.52);
    ctx.lineTo(r * 0.26, -r * 0.76);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSparkleStar(ctx, x, y, r) {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = i % 2 === 0 ? r : r * 0.28;
    const ang = (i * Math.PI) / 4;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function createWrappingTextures(THREE, theme) {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');

  // Rich paper gradient base
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, theme.paperA);
  grad.addColorStop(0.5, theme.paperB);
  grad.addColorStop(1, theme.paperA);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Subtle woven linen paper grain
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  bctx.fillStyle = 'rgba(255,255,255,0.07)';
  for (let y = 0; y < size; y += 4) {
    ctx.fillRect(0, y, size, 1);
    bctx.fillRect(0, y, size, 1);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.035)';
  for (let x = 0; x < size; x += 4) {
    ctx.fillRect(x, 0, 1, size);
  }

  // Diagonal festive diamond lattice stripes
  ctx.strokeStyle = theme.stripe;
  ctx.lineWidth = 3;
  bctx.strokeStyle = '#9a9a9a';
  bctx.lineWidth = 2;
  const step = 64;
  for (let i = -size; i < size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();

    bctx.beginPath();
    bctx.moveTo(i, 0);
    bctx.lineTo(i + size, size);
    bctx.stroke();
  }

  // Embossed snowflakes & golden stars in a clean festive repeat
  ctx.strokeStyle = theme.pattern;
  ctx.fillStyle = theme.pattern;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  bctx.strokeStyle = '#d4d4d4';
  bctx.fillStyle = '#dcdcdc';
  bctx.lineWidth = 2.4;
  bctx.lineCap = 'round';

  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = col * 128 + (row % 2 === 0 ? 48 : 112);
      const cy = row * 128 + 48;
      drawSnowflake(ctx, cx % size, cy % size, 18);
      drawSnowflake(bctx, cx % size, cy % size, 18);

      const sx = (cx + 64) % size;
      const sy = (cy + 58) % size;
      drawSparkleStar(ctx, sx, sy, 10);
      drawSparkleStar(bctx, sx, sy, 10);

      // Tiny gold polka shimmer dots
      ctx.beginPath();
      ctx.arc((cx + 32) % size, (cy + 20) % size, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

function createRibbonTexture(THREE, theme) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');

  // Rich satin base with center highlight gradient across ribbon width
  const grad = ctx.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, theme.ribbon);
  grad.addColorStop(0.5, theme.ribbon);
  grad.addColorStop(1, theme.ribbon);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle satin silk sheen across center
  const sheen = ctx.createLinearGradient(0, 0, 256, 0);
  sheen.addColorStop(0, 'rgba(0,0,0,0.16)');
  sheen.addColorStop(0.25, 'rgba(255,255,255,0.14)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.24)');
  sheen.addColorStop(0.75, 'rgba(255,255,255,0.14)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 256, 256);

  // Fine woven horizontal silk threads
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let y = 0; y < 256; y += 3) ctx.fillRect(0, y, 256, 1);

  // Gold stitched festive edge trim on both sides
  ctx.strokeStyle = theme.ribbonStitch;
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.moveTo(18, 0);
  ctx.lineTo(18, 256);
  ctx.moveTo(238, 0);
  ctx.lineTo(238, 256);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createGiftTagTexture(THREE, recipientName, groupName, senderName) {
  const w = 512;
  const h = 320;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Cream handmade cardstock
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#fffdf7');
  bg.addColorStop(1, '#f7ebd2');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Festive dashed inner border
  ctx.strokeStyle = '#c42733';
  ctx.lineWidth = 5;
  ctx.setLineDash([12, 8]);
  ctx.strokeRect(18, 18, w - 36, h - 36);
  ctx.setLineDash([]);

  // Inner gold hairline
  ctx.strokeStyle = '#d9a441';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  // Eyelet punch near left edge
  ctx.beginPath();
  ctx.arc(54, h / 2, 16, 0, Math.PI * 2);
  ctx.fillStyle = '#d9a441';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(54, h / 2, 9, 0, Math.PI * 2);
  ctx.fillStyle = '#142342';
  ctx.fill();

  // Little holly sprig top-right
  ctx.fillStyle = '#1f6f3f';
  ctx.beginPath();
  ctx.ellipse(w - 78, 62, 18, 9, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(w - 58, 74, 18, 9, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#c42733';
  ctx.beginPath();
  ctx.arc(w - 68, 68, 6, 0, Math.PI * 2);
  ctx.arc(w - 58, 60, 5, 0, Math.PI * 2);
  ctx.fill();

  // Text: "FOR" + recipient name + customizable "From ..." signature
  const safeName = String(recipientName || 'You').slice(0, 28);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#1f5c37';
  ctx.font = 'bold 28px Georgia, serif';
  ctx.fillText('FOR', w / 2 + 16, 86);

  // Auto-fit recipient name
  let fontSize = 62;
  ctx.font = `bold ${fontSize}px "Cabin Sketch", Georgia, serif`;
  while (ctx.measureText(safeName).width > w - 150 && fontSize > 28) {
    fontSize -= 3;
    ctx.font = `bold ${fontSize}px "Cabin Sketch", Georgia, serif`;
  }
  ctx.fillStyle = '#b8242e';
  ctx.fillText(safeName, w / 2 + 16, 158);

  // Subtle divider line
  ctx.strokeStyle = 'rgba(217, 164, 65, 0.65)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(120, 206);
  ctx.lineTo(w - 86, 206);
  ctx.stroke();

  let fromLine = 'From your Secret Santa';
  if (senderName !== undefined) {
    const trimmed = String(senderName || '').trim();
    fromLine = trimmed ? `From ${trimmed.slice(0, 28)}` : 'Open me!';
  }
  ctx.fillStyle = '#4a3d2b';
  ctx.font = 'italic 24px Georgia, serif';
  ctx.fillText(fromLine, w / 2 + 16, 240);

  if (groupName) {
    ctx.fillStyle = '#7a6a53';
    ctx.font = '18px Georgia, serif';
    const shortGroup = String(groupName).length > 34 ? `${String(groupName).slice(0, 33)}…` : String(groupName);
    ctx.fillText(shortGroup, w / 2 + 16, 272);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createGlowTexture(THREE, hexColor, starburst = false) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;

  const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx * 0.92);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.18, `${hexColor}dd`);
  grad.addColorStop(0.42, `${hexColor}44`);
  grad.addColorStop(0.72, `${hexColor}12`);
  grad.addColorStop(1, `${hexColor}00`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  if (starburst) {
    ctx.save();
    ctx.translate(cx, cx);
    const rayGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, cx * 0.8);
    rayGrad.addColorStop(0, 'rgba(255, 253, 238, 0.85)');
    rayGrad.addColorStop(0.45, 'rgba(255, 244, 198, 0.28)');
    rayGrad.addColorStop(1, 'rgba(255, 244, 198, 0)');
    ctx.fillStyle = rayGrad;
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 4);
      ctx.beginPath();
      ctx.ellipse(0, 0, cx * 0.78, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBeamTexture(THREE, hexColor) {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');

  // Soft upward fan of light that fades completely to transparent before every edge
  const grad = ctx.createRadialGradient(size / 2, size * 0.82, 8, size / 2, size * 0.56, size * 0.46);
  grad.addColorStop(0, 'rgba(255, 252, 232, 0.92)');
  grad.addColorStop(0.28, `${hexColor}aa`);
  grad.addColorStop(0.62, `${hexColor}26`);
  grad.addColorStop(1, `${hexColor}00`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSnowPedestalTexture(THREE) {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;

  const grad = ctx.createRadialGradient(cx, cx, 10, cx, cx, cx);
  grad.addColorStop(0, 'rgba(235, 245, 255, 0.32)');
  grad.addColorStop(0.45, 'rgba(180, 212, 245, 0.16)');
  grad.addColorStop(0.75, 'rgba(140, 180, 230, 0.05)');
  grad.addColorStop(1, 'rgba(140, 180, 230, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Soft contact shadow directly under box
  const shadow = ctx.createRadialGradient(cx, cx, 16, cx, cx, 128);
  shadow.addColorStop(0, 'rgba(4, 12, 28, 0.62)');
  shadow.addColorStop(0.55, 'rgba(6, 16, 36, 0.34)');
  shadow.addColorStop(1, 'rgba(6, 16, 36, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, size, size);

  // Sparkling ice flecks on snow surface
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  for (let i = 0; i < 65; i++) {
    const a = (i * 2.39996) % (Math.PI * 2);
    const r = 75 + ((i * 37) % 160);
    const x = cx + Math.cos(a) * r;
    const y = cx + Math.sin(a) * r;
    ctx.beginPath();
    ctx.arc(x, y, 1 + (i % 3) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Rich dark midnight-wood floor texture with warm radial tree-light pool & seamless fade. */
function createDarkFloorTexture(THREE) {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;

  // Deep dark warm-charcoal base
  ctx.fillStyle = '#090b11';
  ctx.fillRect(0, 0, size, size);

  // Subtle dark parquet / hardwood plank lines (echoing a cozy room floor at night)
  const plankW = 64;
  for (let x = 0; x < size; x += plankW) {
    const shade = (x / plankW) % 2 === 0 ? 'rgba(255, 224, 185, 0.022)' : 'rgba(0, 0, 0, 0.08)';
    ctx.fillStyle = shade;
    ctx.fillRect(x, 0, plankW - 2, size);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(x + plankW - 2, 0, 2, size);
  }
  // Subtle wood grain streaks
  ctx.strokeStyle = 'rgba(255, 218, 172, 0.025)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 90; i++) {
    const gx = (i * 37) % size;
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx + ((i % 3) - 1) * 4, size);
    ctx.stroke();
  }

  // Soft warm holiday pool of light across the center of the dark floor
  const pool = ctx.createRadialGradient(cx, cx, 24, cx, cx, cx * 0.92);
  pool.addColorStop(0, 'rgba(255, 206, 134, 0.16)');
  pool.addColorStop(0.38, 'rgba(130, 92, 68, 0.09)');
  pool.addColorStop(0.72, 'rgba(18, 22, 34, 0.03)');
  pool.addColorStop(1, 'rgba(8, 10, 16, 0)');
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, size, size);

  // Smooth circular alpha mask so the 3D floor blends invisibly into the page background
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(cx, cx, size * 0.14, cx, cx, size * 0.48);
  mask.addColorStop(0, 'rgba(0,0,0,1)');
  mask.addColorStop(0.52, 'rgba(0,0,0,0.85)');
  mask.addColorStop(0.80, 'rgba(0,0,0,0.22)');
  mask.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Deep grounded contact shadow + faint colored reflection glow directly under a box on the dark floor. */
function createContactShadowTexture(THREE, tintHex = '#ffd26a') {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size / 2;

  // Soft warm ambient bounce halo around the base
  const bounce = ctx.createRadialGradient(cx, cx, 36, cx, cx, cx);
  bounce.addColorStop(0, `${tintHex}33`);
  bounce.addColorStop(0.55, `${tintHex}14`);
  bounce.addColorStop(1, `${tintHex}00`);
  ctx.fillStyle = bounce;
  ctx.fillRect(0, 0, size, size);

  // Grounded deep contact shadow right under the square base of the gift
  const shadow = ctx.createRadialGradient(cx, cx, 20, cx, cx, cx * 0.72);
  shadow.addColorStop(0, 'rgba(0, 0, 0, 0.92)');
  shadow.addColorStop(0.48, 'rgba(0, 0, 0, 0.74)');
  shadow.addColorStop(0.78, 'rgba(0, 0, 0, 0.28)');
  shadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Build a sculpted wide 3D satin ribbon loop along a 3D teardrop curve. */
function buildBowLoopGeometry(THREE, { length = 0.85, height = 0.52, width = 0.28, thickness = 0.025 } = {}) {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.02, 0),
    new THREE.Vector3(length * 0.45, height * 0.92, 0),
    new THREE.Vector3(length, height * 0.46, 0),
    new THREE.Vector3(length * 0.62, 0.04, 0),
    new THREE.Vector3(0, 0.02, 0),
  ]);
  const segments = 32;
  const pts = curve.getPoints(segments);
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = pts[i];
    // Taper smoothly near the center knot so loops pinch realistically
    const pinch = 0.34 + 0.66 * Math.sin(t * Math.PI);
    const halfW = (width * pinch) / 2;
    const halfT = thickness / 2;

    // 4-point flattened ribbon cross-section around p (spread along Z, thin along normal)
    const tang = curve.getTangent(t).normalize();
    const side = new THREE.Vector3(0, 0, 1);
    const norm = new THREE.Vector3().crossVectors(side, tang).normalize();

    const v0 = p.clone().addScaledVector(side, -halfW).addScaledVector(norm, halfT);
    const v1 = p.clone().addScaledVector(side, halfW).addScaledVector(norm, halfT);
    const v2 = p.clone().addScaledVector(side, halfW).addScaledVector(norm, -halfT);
    const v3 = p.clone().addScaledVector(side, -halfW).addScaledVector(norm, -halfT);

    positions.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z);
    uvs.push(0, t * 2, 1, t * 2, 1, t * 2, 0, t * 2);

    if (i < segments) {
      const a = i * 4;
      const b = (i + 1) * 4;
      // Top surface
      indices.push(a, a + 1, b + 1, a, b + 1, b);
      // Bottom surface
      indices.push(a + 2, a + 3, b + 3, a + 2, b + 3, b + 2);
      // Edges
      indices.push(a + 1, a + 2, b + 2, a + 1, b + 2, b + 1);
      indices.push(a + 3, a, b, a + 3, b, b + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build a wavy draped satin ribbon tail with a gentle curve. */
function buildBowTailGeometry(THREE, { length = 0.92, width = 0.24 } = {}) {
  const segs = 20;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = t * length;
    const y = Math.sin(t * Math.PI * 1.4) * 0.09 - t * t * 0.16;
    const zWave = Math.sin(t * Math.PI * 2) * 0.04;
    const halfW = (width * (0.55 + 0.45 * Math.min(1, t * 2.2))) / 2;
    positions.push(x, y, zWave - halfW, x, y, zWave + halfW);
    uvs.push(0, t * 1.8, 1, t * 1.8);
    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Main WebGL 3D Scene Builder
// ---------------------------------------------------------------------------
async function mountWebGLGift(container, opts) {
  const THREE = await import(THREE_CDN);
  const theme = getWrapTheme(opts.wrapStyle);
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const audio = new FestiveAudio();

  const canvas = document.createElement('canvas');
  canvas.className = 'gift3d-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `Interactive 3D gift box wrapped in ${theme.label} paper for ${opts.recipientName || 'you'}`);
  container.replaceChildren(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
  const camBasePos = new THREE.Vector3(0, 2.7, 6.9);
  const camTarget = new THREE.Vector3(0, 1.0, 0);
  camera.position.copy(camBasePos);
  camera.lookAt(camTarget);

  // ---- Lighting: warm holiday key + crisp winter-blue rim + soft ambient ----
  const hemi = new THREE.HemisphereLight('#fff5e4', '#1d3666', 0.95);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight('#fff2d6', 2.0);
  keyLight.position.set(4.5, 7.5, 5.2);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight('#8ac3ff', 1.25);
  rimLight.position.set(-5.2, 4.0, -4.5);
  scene.add(rimLight);

  const fillLight = new THREE.PointLight('#ffcf78', 1.1, 14);
  fillLight.position.set(-2.4, 2.4, 3.8);
  scene.add(fillLight);

  // ---- Materials & procedural textures ----
  const disposableGeos = [];
  const disposableMats = [];
  const disposableTexs = [];
  const trackGeo = (g) => (disposableGeos.push(g), g);
  const trackMat = (m) => (disposableMats.push(m), m);
  const trackTex = (t) => (disposableTexs.push(t), t);

  const { map: paperMap, bumpMap: paperBump } = createWrappingTextures(THREE, theme);
  trackTex(paperMap);
  trackTex(paperBump);
  const ribbonTex = trackTex(createRibbonTexture(THREE, theme));
  // Wait briefly for web fonts (Cabin Sketch) so the 3D gift tag renders in festive lettering
  if (document.fonts && document.fonts.ready) {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 250))]);
  }
  const tagTex = trackTex(createGiftTagTexture(THREE, opts.recipientName, opts.groupName, opts.senderName));
  const glowTex = trackTex(createGlowTexture(THREE, theme.glow, false));
  const starGlowTex = trackTex(createGlowTexture(THREE, theme.glow, true));
  const beamTex = trackTex(createBeamTexture(THREE, theme.glow));
  const isDarkFloor = Boolean(opts.darkFloor);
  const snowTex = trackTex(isDarkFloor ? createContactShadowTexture(THREE, theme.paperA) : createSnowPedestalTexture(THREE));
  const darkFloorTex = isDarkFloor ? trackTex(createDarkFloorTexture(THREE)) : null;

  const paperMat = trackMat(new THREE.MeshStandardMaterial({
    map: paperMap,
    bumpMap: paperBump,
    bumpScale: 0.018,
    roughness: 0.56,
    metalness: 0.06,
  }));
  const liningMat = trackMat(new THREE.MeshStandardMaterial({
    color: theme.lining,
    roughness: 0.78,
    metalness: 0.02,
  }));
  const goldTrimMat = trackMat(new THREE.MeshStandardMaterial({
    color: '#e8b948',
    roughness: 0.25,
    metalness: 0.65,
  }));
  const makeRibbonMat = () => trackMat(new THREE.MeshStandardMaterial({
    map: ribbonTex,
    roughness: theme.ribbonRough,
    metalness: theme.ribbonMetal,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 1,
  }));

  // ---- Root turntable group (user drags to orbit) ----
  const turntable = new THREE.Group();
  scene.add(turntable);

  if (isDarkFloor && darkFloorTex) {
    const floorPlane = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(4.8, 64)),
      trackMat(new THREE.MeshStandardMaterial({
        map: darkFloorTex,
        roughness: 0.44,
        metalness: 0.16,
        transparent: true,
        depthWrite: false,
      })),
    );
    floorPlane.rotation.x = -Math.PI / 2;
    floorPlane.position.y = -0.025;
    scene.add(floorPlane);
  }

  // Grounded contact shadow / snowy pedestal disc underneath
  const pedestal = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(isDarkFloor ? 2.55 : 3.4, 48)),
    trackMat(new THREE.MeshBasicMaterial({ map: snowTex, transparent: true, depthWrite: false })),
  );
  pedestal.rotation.x = -Math.PI / 2;
  pedestal.position.y = -0.01;
  turntable.add(pedestal);

  // Box assembly (bounces, trembles, floats subtly)
  const giftRoot = new THREE.Group();
  turntable.add(giftRoot);

  // Dimensions
  const W = 2.15;
  const H = 1.75;
  const D = 2.15;
  const T = 0.085;
  const RW = 0.34;

  // Box Floor + Golden Cushioned Liner
  const floorMesh = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(W - 0.02, T, D - 0.02)),
    [paperMat, paperMat, liningMat, paperMat, paperMat, paperMat],
  );
  floorMesh.position.y = T / 2;
  giftRoot.add(floorMesh);

  const innerPad = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(W - T * 2.4, 0.04, D - T * 2.4)),
    trackMat(new THREE.MeshStandardMaterial({
      color: '#ffdf88',
      emissive: theme.glow,
      emissiveIntensity: 0.25,
      roughness: 0.4,
      metalness: 0.3,
    })),
  );
  innerPad.position.y = T + 0.02;
  giftRoot.add(innerPad);

  // 4 Articulated Hinged Walls (pivoted at bottom outer edges so they unfold like petals!)
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z
  const walls = [];
  function addWall({ pivotPos, meshPos, size, materials, unfoldAxis, unfoldAngle, ribbonSize, ribbonOffset, ribbonNormal }) {
    const pivot = new THREE.Group();
    pivot.position.set(pivotPos[0], pivotPos[1], pivotPos[2]);
    const mesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(size[0], size[1], size[2])), materials);
    mesh.position.set(meshPos[0], meshPos[1], meshPos[2]);
    pivot.add(mesh);

    const rMat = makeRibbonMat();
    const strap = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(ribbonSize[0], ribbonSize[1], ribbonSize[2])), rMat);
    strap.position.set(ribbonOffset[0], ribbonOffset[1], ribbonOffset[2]);
    pivot.add(strap);

    giftRoot.add(pivot);
    walls.push({
      pivot,
      unfoldAxis,
      unfoldAngle,
      strap,
      strapMat: rMat,
      strapBasePos: strap.position.clone(),
      ribbonNormal: new THREE.Vector3(...ribbonNormal),
    });
  }

  // Front wall (+Z)
  addWall({
    pivotPos: [0, 0, D / 2],
    meshPos: [0, H / 2, -T / 2],
    size: [W, H, T],
    materials: [paperMat, paperMat, goldTrimMat, paperMat, paperMat, liningMat],
    unfoldAxis: 'x',
    unfoldAngle: 1.28,
    ribbonSize: [RW, H + 0.01, 0.024],
    ribbonOffset: [0, H / 2, 0.014],
    ribbonNormal: [0, 0, 1],
  });
  // Back wall (-Z)
  addWall({
    pivotPos: [0, 0, -D / 2],
    meshPos: [0, H / 2, T / 2],
    size: [W, H, T],
    materials: [paperMat, paperMat, goldTrimMat, paperMat, liningMat, paperMat],
    unfoldAxis: 'x',
    unfoldAngle: -1.28,
    ribbonSize: [RW, H + 0.01, 0.024],
    ribbonOffset: [0, H / 2, -0.014],
    ribbonNormal: [0, 0, -1],
  });
  // Right wall (+X)
  addWall({
    pivotPos: [W / 2, 0, 0],
    meshPos: [-T / 2, H / 2, 0],
    size: [T, H, D - T * 2],
    materials: [paperMat, liningMat, goldTrimMat, paperMat, paperMat, paperMat],
    unfoldAxis: 'z',
    unfoldAngle: -1.28,
    ribbonSize: [0.024, H + 0.01, RW],
    ribbonOffset: [0.014, H / 2, 0],
    ribbonNormal: [1, 0, 0],
  });
  // Left wall (-X)
  addWall({
    pivotPos: [-W / 2, 0, 0],
    meshPos: [T / 2, H / 2, 0],
    size: [T, H, D - T * 2],
    materials: [liningMat, paperMat, goldTrimMat, paperMat, paperMat, paperMat],
    unfoldAxis: 'z',
    unfoldAngle: 1.28,
    ribbonSize: [0.024, H + 0.01, RW],
    ribbonOffset: [-0.014, H / 2, 0],
    ribbonNormal: [-1, 0, 0],
  });

  // ---- Magical glowing core inside the box ----
  const innerLight = new THREE.PointLight(theme.glow, 0, 14);
  innerLight.position.set(0, 0.9, 0);
  giftRoot.add(innerLight);

  // Volumetric upward glow rays inside the box (visible when lid lifts)
  const beamGroup = new THREE.Group();
  beamGroup.position.set(0, 0.35, 0);
  const beamMat = trackMat(new THREE.MeshBasicMaterial({
    map: beamTex,
    color: theme.glow,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  for (let i = 0; i < 3; i++) {
    const plane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(3.8, 3.8)), beamMat);
    plane.position.y = 1.45;
    plane.rotation.y = (i * Math.PI) / 3;
    beamGroup.add(plane);
  }
  giftRoot.add(beamGroup);

  // Floating radiant holiday star/orb emblem that rises out of the open box!
  const magicCore = new THREE.Group();
  magicCore.position.set(0, 0.65, 0);
  magicCore.scale.setScalar(0.01);
  const coreStarMesh = new THREE.Mesh(
    trackGeo(new THREE.OctahedronGeometry(0.42, 0)),
    trackMat(new THREE.MeshStandardMaterial({
      color: '#ffe594',
      emissive: '#ffbe3d',
      emissiveIntensity: 0.75,
      metalness: 0.75,
      roughness: 0.18,
    })),
  );
  const coreHalo = new THREE.Sprite(
    trackMat(new THREE.SpriteMaterial({
      map: starGlowTex,
      color: theme.glow,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })),
  );
  coreHalo.scale.set(2.4, 2.4, 1);
  magicCore.add(coreStarMesh, coreHalo);
  giftRoot.add(magicCore);

  // ---- Separate hollow fitted 3D Lid ----
  const LW = W + 0.16;
  const LD = D + 0.16;
  const LH = 0.42;
  const LT = 0.075;
  const lidBaseY = H - LH + LT; // lid sits snugly overlapping upper rim of box

  const lidGroup = new THREE.Group();
  lidGroup.position.set(0, lidBaseY, 0);
  giftRoot.add(lidGroup);

  // Lid top slab (paper outside, cream lining inside!)
  const lidTop = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(LW, LT, LD)),
    [paperMat, paperMat, paperMat, liningMat, paperMat, paperMat],
  );
  lidTop.position.y = LH - LT / 2;
  lidGroup.add(lidTop);

  // 4 hollow skirt walls around the lid
  const skirtH = LH - LT;
  const skirtY = skirtH / 2;
  const frontSkirt = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(LW, skirtH, LT)),
    [paperMat, paperMat, paperMat, goldTrimMat, paperMat, liningMat],
  );
  frontSkirt.position.set(0, skirtY, LD / 2 - LT / 2);

  const backSkirt = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(LW, skirtH, LT)),
    [paperMat, paperMat, paperMat, goldTrimMat, liningMat, paperMat],
  );
  backSkirt.position.set(0, skirtY, -LD / 2 + LT / 2);

  const rightSkirt = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(LT, skirtH, LD - LT * 2)),
    [paperMat, liningMat, paperMat, goldTrimMat, paperMat, paperMat],
  );
  rightSkirt.position.set(LW / 2 - LT / 2, skirtY, 0);

  const leftSkirt = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(LT, skirtH, LD - LT * 2)),
    [liningMat, paperMat, paperMat, goldTrimMat, paperMat, paperMat],
  );
  leftSkirt.position.set(-LW / 2 + LT / 2, skirtY, 0);
  lidGroup.add(frontSkirt, backSkirt, rightSkirt, leftSkirt);

  // Glowing golden light seam peeking from under the lid once ribbon is untied
  const seamMat = trackMat(new THREE.MeshBasicMaterial({
    color: theme.glow,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  const seamMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(W + 0.06, 0.14, D + 0.06)), seamMat);
  seamMesh.position.set(0, H - LH + 0.02, 0);
  giftRoot.add(seamMesh);

  // ---- Lid Cross Ribbons ----
  const lidRibbons = [];
  const lidRibbonMat = makeRibbonMat();
  const topStrapX = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(LW + 0.03, 0.026, RW)), lidRibbonMat);
  topStrapX.position.set(0, LH + 0.013, 0);
  const topStrapZ = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(RW, 0.028, LD + 0.03)), lidRibbonMat);
  topStrapZ.position.set(0, LH + 0.015, 0);
  // Skirt vertical ribbon wraps
  const skirtStrapF = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(RW, LH + 0.01, 0.024)), lidRibbonMat);
  skirtStrapF.position.set(0, LH / 2, LD / 2 + 0.013);
  const skirtStrapB = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(RW, LH + 0.01, 0.024)), lidRibbonMat);
  skirtStrapB.position.set(0, LH / 2, -LD / 2 - 0.013);
  const skirtStrapR = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.024, LH + 0.01, RW)), lidRibbonMat);
  skirtStrapR.position.set(LW / 2 + 0.013, LH / 2, 0);
  const skirtStrapL = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.024, LH + 0.01, RW)), lidRibbonMat);
  skirtStrapL.position.set(-LW / 2 - 0.013, LH / 2, 0);

  const lidRibbonGroup = new THREE.Group();
  lidRibbonGroup.add(topStrapX, topStrapZ, skirtStrapF, skirtStrapB, skirtStrapR, skirtStrapL);
  lidGroup.add(lidRibbonGroup);
  lidRibbons.push({ group: lidRibbonGroup, mat: lidRibbonMat });

  // ---- Sculpted 3D Luxury Satin Bow ----
  const bowGroup = new THREE.Group();
  bowGroup.position.set(0, LH + 0.02, 0);
  lidGroup.add(bowGroup);

  const bowMat = makeRibbonMat();
  const outerLoopGeo = trackGeo(buildBowLoopGeometry(THREE, { length: 0.88, height: 0.56, width: 0.30, thickness: 0.026 }));
  const innerLoopGeo = trackGeo(buildBowLoopGeometry(THREE, { length: 0.62, height: 0.44, width: 0.24, thickness: 0.022 }));
  const tailGeo = trackGeo(buildBowTailGeometry(THREE, { length: 0.98, width: 0.25 }));

  const bowLoops = [];
  // 4 primary lush loops (cross angles)
  for (let i = 0; i < 4; i++) {
    const loop = new THREE.Mesh(outerLoopGeo, bowMat);
    const baseAngle = (i * Math.PI) / 2 + Math.PI / 4;
    loop.rotation.y = baseAngle;
    bowGroup.add(loop);
    bowLoops.push({ mesh: loop, baseAngle, isOuter: true });
  }
  // 4 inner fuller loops
  for (let i = 0; i < 4; i++) {
    const loop = new THREE.Mesh(innerLoopGeo, bowMat);
    const baseAngle = (i * Math.PI) / 2;
    loop.rotation.y = baseAngle;
    loop.position.y = 0.03;
    bowGroup.add(loop);
    bowLoops.push({ mesh: loop, baseAngle, isOuter: false });
  }
  // 2 cascading wavy tails
  const tail1 = new THREE.Mesh(tailGeo, bowMat);
  tail1.position.set(0, 0.04, 0);
  tail1.rotation.y = 0.55;
  const tail2 = new THREE.Mesh(tailGeo, bowMat);
  tail2.position.set(0, 0.04, 0);
  tail2.rotation.y = Math.PI + 0.42;
  bowGroup.add(tail1, tail2);

  // Pillowy center satin knot
  const knot = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.19, 20, 16)), bowMat);
  knot.scale.set(1.08, 0.72, 1.08);
  knot.position.y = 0.11;
  bowGroup.add(knot);

  // ---- Hanging Festive Gift Tag (dangling cleanly in front of the box from the bow) ----
  const tagPivot = new THREE.Group();
  tagPivot.position.set(0.42, LH + 0.03, LD / 2 + 0.04);
  lidGroup.add(tagPivot);

  // Gold cord running from bow center to lid edge, then dropping to tag eyelet
  const topCord = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 1.26, 8)),
    goldTrimMat,
  );
  topCord.position.set(-0.21, 0.03, -0.60);
  topCord.rotation.set(Math.PI / 2, 0, -0.34);
  tagPivot.add(topCord);

  const dropCord = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.42, 8)),
    goldTrimMat,
  );
  dropCord.position.set(0.04, -0.18, 0.07);
  dropCord.rotation.set(0.28, 0, -0.16);
  tagPivot.add(dropCord);

  const tagMatFront = trackMat(new THREE.MeshStandardMaterial({
    map: tagTex,
    roughness: 0.62,
    metalness: 0.04,
    transparent: true,
    opacity: 1,
  }));
  const tagMatBack = trackMat(new THREE.MeshStandardMaterial({
    color: '#faf0da',
    roughness: 0.75,
    transparent: true,
    opacity: 1,
  }));
  const tagCard = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.92, 0.56, 0.022)),
    [tagMatBack, tagMatBack, tagMatBack, tagMatBack, tagMatFront, tagMatBack],
  );
  tagCard.position.set(0.32, -0.52, 0.14);
  tagCard.rotation.set(-0.08, 0.18, -0.22);
  tagPivot.add(tagCard);

  // ---- Ambient Floating Fairy Bokeh Lights around the scene ----
  const bokehSprites = [];
  const bokehCount = 24;
  for (let i = 0; i < bokehCount; i++) {
    const isWarm = i % 3 !== 0;
    const mat = trackMat(new THREE.SpriteMaterial({
      map: isWarm ? glowTex : starGlowTex,
      color: isWarm ? '#ffe29c' : '#a8d5ff',
      transparent: true,
      opacity: 0.20 + (i % 5) * 0.06,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    const sprite = new THREE.Sprite(mat);
    const radius = 1.85 + (i % 6) * 0.32;
    const angle = (i / bokehCount) * Math.PI * 2;
    const baseY = 0.35 + ((i * 0.67) % 2.9);
    sprite.position.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius - 0.6);
    const s = 0.16 + (i % 4) * 0.095;
    sprite.scale.set(s, s, 1);
    scene.add(sprite);
    bokehSprites.push({ sprite, radius, angle, baseY, speed: 0.08 + (i % 5) * 0.03, phase: i * 1.1 });
  }

  // ---- 3D Celebration Confetti & Gold Sparkle Particles ----
  const CONFETTI_COUNT = 180;
  const confettiGeo = trackGeo(new THREE.PlaneGeometry(0.16, 0.09));
  const confettiMat = trackMat(new THREE.MeshStandardMaterial({
    color: '#ffffff',
    roughness: 0.3,
    metalness: 0.55,
    side: THREE.DoubleSide,
  }));
  const confettiMesh = new THREE.InstancedMesh(confettiGeo, confettiMat, CONFETTI_COUNT);
  confettiMesh.visible = false;
  confettiMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const confettiState = [];
  const tmpColor = new THREE.Color();
  const tmpObj = new THREE.Object3D();

  for (let i = 0; i < CONFETTI_COUNT; i++) {
    tmpColor.set(theme.confetti[i % theme.confetti.length]);
    confettiMesh.setColorAt(i, tmpColor);
    confettiState.push({
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(),
      spin: new THREE.Vector3(),
      scale: 1,
      life: 0,
      maxLife: 4,
    });
  }
  if (confettiMesh.instanceColor) confettiMesh.instanceColor.needsUpdate = true;
  scene.add(confettiMesh);

  // Rising golden star sparkles (for unboxing + continuous gentle shimmer)
  const SPARKLE_COUNT = 54;
  const sparkleSprites = [];
  for (let i = 0; i < SPARKLE_COUNT; i++) {
    const smat = trackMat(new THREE.SpriteMaterial({
      map: starGlowTex,
      color: i % 2 === 0 ? '#ffe89c' : '#ffffff',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    const sp = new THREE.Sprite(smat);
    sp.visible = false;
    scene.add(sp);
    sparkleSprites.push({
      sprite: sp,
      mat: smat,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 2,
      size: 0.25,
    });
  }

  function launchConfetti() {
    confettiMesh.visible = true;
    for (let i = 0; i < CONFETTI_COUNT; i++) {
      const p = confettiState[i];
      const angle = Math.random() * Math.PI * 2;
      const spread = 0.7 + Math.random() * 2.8;
      p.pos.set((Math.random() - 0.5) * 1.1, 1.1 + Math.random() * 0.5, (Math.random() - 0.5) * 1.1);
      p.vel.set(Math.cos(angle) * spread, 4.2 + Math.random() * 4.4, Math.sin(angle) * spread);
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.spin.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
      p.scale = 0.65 + Math.random() * 0.9;
      p.life = 0;
      p.maxLife = 3.2 + Math.random() * 2.4;
    }
    for (let i = 0; i < SPARKLE_COUNT; i++) {
      const sp = sparkleSprites[i];
      const angle = Math.random() * Math.PI * 2;
      const r = 0.3 + Math.random() * 2.2;
      sp.sprite.visible = true;
      sp.pos.set((Math.random() - 0.5) * 0.9, 1.0 + Math.random() * 0.4, (Math.random() - 0.5) * 0.9);
      sp.vel.set(Math.cos(angle) * r, 2.0 + Math.random() * 3.4, Math.sin(angle) * r);
      sp.life = 0;
      sp.maxLife = 1.8 + Math.random() * 2.0;
      sp.size = 0.18 + Math.random() * 0.32;
    }
  }

  // ---- Interactive Orbit + Tap/Click Detection ----
  let rotY = -0.38;
  let rotX = 0.08;
  let rotVelY = 0;
  let rotVelX = 0;
  let dragging = false;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let pointerLastX = 0;
  let pointerLastY = 0;
  let pointerMoved = 0;
  let hovering = false;

  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true;
    pointerStartX = pointerLastX = e.clientX;
    pointerStartY = pointerLastY = e.clientY;
    pointerMoved = 0;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  const onPointerMove = (e) => {
    if (!dragging) {
      hovering = true;
      return;
    }
    const dx = e.clientX - pointerLastX;
    const dy = e.clientY - pointerLastY;
    pointerLastX = e.clientX;
    pointerLastY = e.clientY;
    pointerMoved += Math.hypot(dx, dy);
    rotY += dx * 0.0085;
    rotX = Math.max(-0.22, Math.min(0.45, rotX + dy * 0.005));
    rotVelY = dx * 0.0022;
    rotVelX = dy * 0.0012;
  };

  const onPointerUp = (e) => {
    if (!dragging) return;
    dragging = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (pointerMoved < 10) {
      // Short click/tap on the 3D box triggers the next unwrapping step!
      advance();
    }
  };

  const onPointerLeave = () => { hovering = false; };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);

  // ---- Responsive Resize ----
  function resize() {
    const rect = container.getBoundingClientRect();
    const w = Math.max(280, Math.floor(rect.width));
    const h = Math.max(300, Math.floor(rect.height));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Pull camera slightly back on narrow mobile viewports so the full unfolded box fits generously
    const narrowFactor = w < 520 ? Math.min(1.38, 520 / w) : 1;
    camBasePos.set(0, 2.65 * (0.95 + 0.05 * narrowFactor), 6.8 * narrowFactor);
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  if (ro) ro.observe(container);
  window.addEventListener('resize', resize);

  // ---- Stage State Machine ----
  // Stages: 'wrapped' -> 'untying' -> 'untied' -> 'opening' -> 'opened'
  let stage = 'wrapped';
  let stageTime = 0;
  let totalTime = 0;
  let confettiFired = false;

  function emitStage(next) {
    stage = next;
    stageTime = 0;
    canvas.dataset.stage = next;
    if (typeof opts.onStageChange === 'function') {
      opts.onStageChange(next);
    }
  }

  function advance() {
    if (stage === 'wrapped') {
      audio.playRibbonUntie();
      if (reduceMotion) {
        applyUntiedPose();
        emitStage('untied');
      } else {
        emitStage('untying');
      }
    } else if (stage === 'untied') {
      audio.playUnboxFanfare();
      confettiFired = false;
      if (reduceMotion) {
        applyUntiedPose();
        applyOpenedPose();
        emitStage('opened');
      } else {
        emitStage('opening');
      }
    }
  }

  function skipToOpened() {
    applyUntiedPose();
    applyOpenedPose();
    if (!reduceMotion) launchConfetti();
    emitStage('opened');
  }

  function applyUntiedPose() {
    bowGroup.visible = false;
    tagPivot.visible = false;
    lidRibbonGroup.visible = false;
    for (const w of walls) {
      w.strap.visible = false;
      w.strapMat.opacity = 0;
    }
    bowMat.opacity = 0;
    lidRibbonMat.opacity = 0;
    tagMatFront.opacity = 0;
    tagMatBack.opacity = 0;
    seamMat.opacity = 0.65;
    innerLight.intensity = 1.3;
  }

  function applyOpenedPose() {
    lidGroup.position.set(-2.35, 0.25, -1.95);
    lidGroup.rotation.set(0.35, 0.8, 0.42);
    for (const w of walls) {
      w.pivot.rotation[w.unfoldAxis] = w.unfoldAngle;
    }
    seamMat.opacity = 0;
    innerLight.intensity = 2.6;
    beamMat.opacity = 0.42;
    magicCore.position.set(0, 1.55, 0);
    magicCore.scale.setScalar(1);
  }

  function replay() {
    confettiFired = false;
    confettiMesh.visible = false;
    for (const sp of sparkleSprites) {
      sp.sprite.visible = false;
      sp.mat.opacity = 0;
    }
    giftRoot.position.set(0, 0, 0);
    giftRoot.rotation.set(0, 0, 0);
    giftRoot.scale.set(1, 1, 1);

    lidGroup.position.set(0, lidBaseY, 0);
    lidGroup.rotation.set(0, 0, 0);
    lidGroup.visible = true;

    bowGroup.position.set(0, LH + 0.02, 0);
    bowGroup.rotation.set(0, 0, 0);
    bowGroup.scale.set(1, 1, 1);
    bowGroup.visible = true;
    bowMat.opacity = 1;
    for (const l of bowLoops) {
      l.mesh.position.set(0, l.isOuter ? 0 : 0.03, 0);
      l.mesh.rotation.set(0, l.baseAngle, 0);
      l.mesh.scale.set(1, 1, 1);
    }

    lidRibbonGroup.visible = true;
    lidRibbonGroup.position.set(0, 0, 0);
    lidRibbonGroup.scale.set(1, 1, 1);
    lidRibbonMat.opacity = 1;

    tagPivot.visible = true;
    tagPivot.position.set(0.42, LH + 0.03, LD / 2 + 0.04);
    tagPivot.rotation.set(0, 0, 0);
    tagMatFront.opacity = 1;
    tagMatBack.opacity = 1;

    for (const w of walls) {
      w.pivot.rotation.set(0, 0, 0);
      w.strap.visible = true;
      w.strap.position.copy(w.strapBasePos);
      w.strap.rotation.set(0, 0, 0);
      w.strap.scale.set(1, 1, 1);
      w.strapMat.opacity = 1;
    }

    seamMat.opacity = 0;
    innerLight.intensity = 0;
    beamMat.opacity = 0;
    magicCore.position.set(0, 0.65, 0);
    magicCore.scale.setScalar(0.01);

    rotY = -0.38;
    rotX = 0.08;
    rotVelY = 0;
    rotVelX = 0;
    emitStage('wrapped');
  }

  // ---- Render Loop ----
  let rafId = null;
  let lastTs = 0;
  let destroyed = false;

  function animate(ts) {
    if (destroyed) return;
    rafId = requestAnimationFrame(animate);
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
    lastTs = ts;
    totalTime += dt;
    stageTime += dt;

    // Smooth turntable inertia + gentle idle auto-rotation
    if (!dragging) {
      rotY += rotVelY + (reduceMotion ? 0 : (stage === 'opened' ? 0.16 : 0.24) * dt);
      rotX = Math.max(-0.22, Math.min(0.45, rotX + rotVelX));
      rotVelY *= Math.pow(0.05, dt);
      rotVelX *= Math.pow(0.05, dt);
      // Gently return tilt towards neutral viewing angle
      rotX += (0.08 - rotX) * Math.min(1, dt * 1.4);
    }
    turntable.rotation.y = rotY;
    turntable.rotation.x = rotX;

    // Orbit warm shimmer light slightly so satin ribbon gleams continuously
    fillLight.position.x = Math.cos(totalTime * 0.7) * 3.4;
    fillLight.position.z = Math.sin(totalTime * 0.7) * 3.4 + 1.2;

    // Drift ambient fairy bokeh lights
    if (!reduceMotion) {
      for (const b of bokehSprites) {
        const a = b.angle + totalTime * b.speed;
        b.sprite.position.x = Math.cos(a) * b.radius;
        b.sprite.position.z = Math.sin(a) * b.radius - 0.6;
        b.sprite.position.y = b.baseY + Math.sin(totalTime * 1.1 + b.phase) * 0.24;
      }
    }

    // ---- Stage-specific 3D choreography ----
    if (stage === 'wrapped') {
      const bob = (reduceMotion || isDarkFloor) ? 0 : Math.sin(totalTime * 2.1) * 0.055;
      const hoverLift = hovering && !reduceMotion ? (isDarkFloor ? 0.04 : 0.06) : 0;
      giftRoot.position.y += (bob + hoverLift - giftRoot.position.y) * Math.min(1, dt * 8);
      if (!reduceMotion) {
        tagPivot.rotation.z = Math.sin(totalTime * 2.4) * 0.06;
        tagPivot.rotation.x = Math.cos(totalTime * 1.9) * 0.04;
      }
    } else if (stage === 'untying') {
      const dur = 1.15;
      const p = clamp01(stageTime / dur);
      const e = easeOutCubic(p);

      // Bow unties: loops flare open, lift upward swirling, and fade gracefully
      bowGroup.position.y = LH + 0.02 + e * 1.75;
      bowGroup.rotation.y = e * 2.6;
      bowGroup.scale.setScalar(1 + e * 0.32);
      bowMat.opacity = clamp01(1 - Math.max(0, (p - 0.35) / 0.65));
      for (const l of bowLoops) {
        l.mesh.rotation.z = -e * 0.85;
      }

      // Gift tag lifts & drifts smoothly away
      tagPivot.position.y = LH + 0.03 + e * 1.15;
      tagPivot.position.x = 0.42 + e * 0.85;
      tagPivot.rotation.z = e * 0.55;
      const tagFade = clamp01(1 - Math.max(0, (p - 0.2) / 0.65));
      tagMatFront.opacity = tagFade;
      tagMatBack.opacity = tagFade;

      // Lid ribbons expand & lift off
      lidRibbonGroup.position.y = e * 0.65;
      lidRibbonGroup.scale.set(1 + e * 0.22, 1 + e * 0.15, 1 + e * 0.22);
      lidRibbonMat.opacity = clamp01(1 - Math.max(0, (p - 0.25) / 0.65));

      // Wall ribbon straps peel outward from each side face!
      for (const w of walls) {
        const peel = easeInOutQuart(p);
        w.strap.position.copy(w.strapBasePos).addScaledVector(w.ribbonNormal, peel * 0.95);
        w.strap.position.y += peel * 0.28;
        w.strap.scale.y = 1 - peel * 0.25;
        w.strapMat.opacity = clamp01(1 - Math.max(0, (p - 0.25) / 0.65));
      }

      // Golden magic glow starts awakening inside the seam!
      seamMat.opacity = e * 0.72;
      innerLight.intensity = e * 1.4;
      giftRoot.position.y = Math.sin(p * Math.PI) * 0.1;

      if (p >= 1) {
        applyUntiedPose();
        emitStage('untied');
      }
    } else if (stage === 'untied') {
      // Excited eager tremble + pulsing golden light leaking under the lid!
      const pulse = 0.55 + 0.35 * Math.sin(totalTime * 5.2);
      seamMat.opacity = pulse;
      innerLight.intensity = 1.1 + 0.75 * Math.sin(totalTime * 5.2);
      if (!reduceMotion) {
        // Lid hops & tilts playfully as if bursting to open
        const hop = Math.max(0, Math.sin(totalTime * 4.4)) * 0.085;
        lidGroup.position.y = lidBaseY + 0.03 + hop;
        lidGroup.rotation.z = Math.sin(totalTime * 8.8) * 0.032;
        lidGroup.rotation.x = Math.cos(totalTime * 7.2) * 0.025;
        giftRoot.position.y = Math.sin(totalTime * 2.6) * 0.04;
      }
    } else if (stage === 'opening') {
      const anticDur = 0.34;
      const burstDur = 1.35;

      if (stageTime < anticDur) {
        // Anticipation squash & rapid excited tremble
        const a = clamp01(stageTime / anticDur);
        const squash = Math.sin(a * Math.PI);
        giftRoot.scale.set(1 + squash * 0.09, 1 - squash * 0.12, 1 + squash * 0.09);
        giftRoot.rotation.z = Math.sin(stageTime * 55) * 0.055 * (1 - a * 0.3);
        lidGroup.position.y = lidBaseY + a * 0.06;
        innerLight.intensity = 1.6 + a * 3.0;
        seamMat.opacity = 0.85 + a * 0.15;
      } else {
        if (!confettiFired) {
          confettiFired = true;
          launchConfetti();
        }
        const b = clamp01((stageTime - anticDur) / burstDur);
        const bOut = easeOutQuint(b);
        const bBack = easeOutBack(Math.min(1, b * 1.15), 1.35);

        // Snap giftRoot scale back with springy pop
        const popScale = 1 + Math.sin(Math.min(1, b * 3.5) * Math.PI) * 0.06;
        giftRoot.scale.set(popScale, popScale, popScale);
        giftRoot.rotation.z *= Math.max(0, 1 - dt * 16);

        // Lid launches in a graceful spinning 3D arc and settles behind/left!
        const arcY = Math.sin(bOut * Math.PI) * 2.6;
        lidGroup.position.set(
          -2.35 * bOut,
          lidBaseY * (1 - bOut) + 0.25 * bOut + arcY,
          -1.95 * bOut,
        );
        lidGroup.rotation.set(0.35 * bOut + (1 - bOut) * 0.9, 0.8 * bOut + bOut * Math.PI * 1.4, 0.42 * bOut);

        // 4 Walls unfold outward like a luxury explosion box!
        const wallProg = easeOutBack(clamp01((b - 0.06) / 0.72), 1.1);
        for (const w of walls) {
          w.pivot.rotation[w.unfoldAxis] = w.unfoldAngle * wallProg;
        }

        // Golden light burst & volumetric beams
        seamMat.opacity = Math.max(0, 1 - b * 4);
        innerLight.intensity = 4.8 * (1 - b * 0.45);
        beamMat.opacity = Math.sin(Math.min(1, b * 1.3) * Math.PI * 0.5) * 0.48;
        beamGroup.rotation.y += dt * 0.35;

        // Radiant star core rises smoothly out of the box!
        const coreProg = easeOutBack(clamp01((b - 0.1) / 0.78), 1.2);
        magicCore.position.y = 0.65 + coreProg * 0.95;
        magicCore.scale.setScalar(Math.max(0.01, coreProg));
        coreStarMesh.rotation.y += dt * 1.8;
        coreStarMesh.rotation.x += dt * 0.9;

        if (b >= 1) {
          giftRoot.scale.set(1, 1, 1);
          giftRoot.rotation.set(0, 0, 0);
          emitStage('opened');
        }
      }
    } else if (stage === 'opened') {
      // Serene glowing open box alive in the background
      innerLight.intensity = 2.2 + Math.sin(totalTime * 2.3) * 0.4;
      beamMat.opacity = 0.34 + Math.sin(totalTime * 1.8) * 0.08;
      beamGroup.rotation.y += dt * 0.18;
      magicCore.position.y = 1.55 + Math.sin(totalTime * 2.1) * 0.12;
      coreStarMesh.rotation.y += dt * 0.85;
      coreStarMesh.rotation.x = Math.sin(totalTime * 1.2) * 0.35;
    }

    // ---- Update 3D Confetti & Sparkle Particles ----
    if (confettiMesh.visible) {
      let aliveCount = 0;
      for (let i = 0; i < CONFETTI_COUNT; i++) {
        const p = confettiState[i];
        p.life += dt;
        if (p.life < p.maxLife) {
          aliveCount++;
          p.vel.y -= 4.8 * dt; // gravity
          p.vel.multiplyScalar(Math.pow(0.42, dt)); // air drag / flutter
          p.pos.addScaledVector(p.vel, dt);
          p.pos.x += Math.sin(totalTime * 5 + i) * 0.45 * dt; // leaf-like sway
          p.rot.x += p.spin.x * dt;
          p.rot.y += p.spin.y * dt;
          p.rot.z += p.spin.z * dt;
          const fade = clamp01(1 - Math.max(0, (p.life - p.maxLife * 0.72) / (p.maxLife * 0.28)));
          tmpObj.position.copy(p.pos);
          tmpObj.rotation.copy(p.rot);
          tmpObj.scale.setScalar(p.scale * fade);
        } else {
          tmpObj.position.set(0, -50, 0);
          tmpObj.scale.setScalar(0.0001);
        }
        tmpObj.updateMatrix();
        confettiMesh.setMatrixAt(i, tmpObj.matrix);
      }
      confettiMesh.instanceMatrix.needsUpdate = true;
      if (aliveCount === 0) confettiMesh.visible = false;
    }

    for (let i = 0; i < SPARKLE_COUNT; i++) {
      const sp = sparkleSprites[i];
      if (!sp.sprite.visible) continue;
      sp.life += dt;
      if (sp.life < sp.maxLife) {
        sp.vel.y -= 1.2 * dt;
        sp.vel.multiplyScalar(Math.pow(0.55, dt));
        sp.pos.addScaledVector(sp.vel, dt);
        sp.sprite.position.copy(sp.pos);
        const norm = sp.life / sp.maxLife;
        const alpha = norm < 0.15 ? norm / 0.15 : 1 - (norm - 0.15) / 0.85;
        sp.mat.opacity = clamp01(alpha) * 0.9;
        const s = sp.size * (0.6 + 0.5 * Math.sin(norm * Math.PI));
        sp.sprite.scale.set(s, s, 1);
      } else {
        sp.sprite.visible = false;
        sp.mat.opacity = 0;
      }
    }

    // Smooth camera framing (slightly elevates when opened so unfolded box shines!)
    const targetCamY = stage === 'opened' || stage === 'opening' ? camBasePos.y + 0.35 : camBasePos.y;
    const targetCamZ = stage === 'opened' || stage === 'opening' ? camBasePos.z + 0.45 : camBasePos.z;
    camera.position.y += (targetCamY - camera.position.y) * Math.min(1, dt * 3.2);
    camera.position.z += (targetCamZ - camera.position.z) * Math.min(1, dt * 3.2);
    camera.lookAt(camTarget);

    renderer.render(scene, camera);
  }

  emitStage('wrapped');
  rafId = requestAnimationFrame(animate);

  return {
    engine: 'webgl',
    advance,
    skipToOpened,
    replay,
    setMuted: (m) => audio.setMuted(m),
    getStage: () => stage,
    destroy() {
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      audio.destroy();
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
      disposableTexs.forEach((t) => t.dispose());
      renderer.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Graceful CSS 3D Fallback (used only if WebGL or Three.js CDN is unavailable)
// ---------------------------------------------------------------------------
function mountCss3DGift(container, opts) {
  const theme = getWrapTheme(opts.wrapStyle);
  const audio = new FestiveAudio();
  let stage = 'wrapped';
  const timers = [];

  const scene = document.createElement('div');
  scene.className = `css3d-stage css3d-stage--${theme.id}`;
  scene.setAttribute('role', 'button');
  scene.setAttribute('tabindex', '0');
  scene.setAttribute('aria-label', `3D gift box for ${opts.recipientName || 'you'}`);

  const cube = document.createElement('div');
  cube.className = 'css3d-box';

  for (const face of ['front', 'back', 'left', 'right', 'bottom']) {
    const f = document.createElement('div');
    f.className = `css3d-face css3d-face--${face}`;
    cube.append(f);
  }
  const lid = document.createElement('div');
  lid.className = 'css3d-lid';
  const bow = document.createElement('div');
  bow.className = 'css3d-bow';
  lid.append(bow);

  const glow = document.createElement('div');
  glow.className = 'css3d-glow';
  cube.append(glow, lid);

  const tag = document.createElement('div');
  tag.className = 'css3d-tag';
  tag.textContent = `For ${opts.recipientName || 'you'}`;
  scene.append(cube, tag);
  container.replaceChildren(scene);

  function setStage(next) {
    stage = next;
    scene.dataset.stage = next;
    if (typeof opts.onStageChange === 'function') opts.onStageChange(next);
  }

  function advance() {
    if (stage === 'wrapped') {
      audio.playRibbonUntie();
      setStage('untying');
      timers.push(setTimeout(() => setStage('untied'), 750));
    } else if (stage === 'untied') {
      audio.playUnboxFanfare();
      setStage('opening');
      timers.push(setTimeout(() => setStage('opened'), 1100));
    }
  }

  function skipToOpened() {
    timers.splice(0).forEach(clearTimeout);
    setStage('opened');
  }

  function replay() {
    timers.splice(0).forEach(clearTimeout);
    setStage('wrapped');
  }

  scene.addEventListener('click', advance);
  scene.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      advance();
    }
  });

  setStage('wrapped');

  return {
    engine: 'css3d',
    advance,
    skipToOpened,
    replay,
    setMuted: (m) => audio.setMuted(m),
    getStage: () => stage,
    destroy() {
      timers.splice(0).forEach(clearTimeout);
      audio.destroy();
    },
  };
}

/**
 * Mount the interactive 3D gift box into `container`.
 * Automatically uses Three.js WebGL and falls back cleanly to CSS 3D if unavailable.
 */
export async function mountGift3D(container, opts = {}) {
  try {
    return await mountWebGLGift(container, opts);
  } catch (err) {
    console.warn('WebGL 3D gift unavailable, using CSS 3D fallback:', err);
    return mountCss3DGift(container, opts);
  }
}

// ---------------------------------------------------------------------------
// Full-Screen Dark-Floor Multi-Gift 3D Stage (for iPad "Under the Tree")
// Places huge, borderless 3D gift boxes directly on a shared dark reflective
// floor with grounded shadows, raycast tap-to-open, and projected screen coords
// for floating calligraphic nameplates directly in front of each box.
// ---------------------------------------------------------------------------
export async function mountGiftFloor3D(container, items, { onSelect, onLayout } = {}) {
  if (!Array.isArray(items) || items.length === 0) return { engine: 'none', destroy() {} };

  try {
    const THREE = await import(THREE_CDN);
    if (document.fonts && document.fonts.ready) {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 250))]);
    }
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const canvas = document.createElement('canvas');
    canvas.className = 'tree-floor-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute(
      'aria-label',
      `3D gifts under the Christmas tree: ${items.map((i) => i.recipientName).join(', ')}`,
    );
    container.replaceChildren(canvas);

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);

    // Cozy holiday tree lighting on a dark floor
    scene.add(new THREE.HemisphereLight('#fff2db', '#141928', 0.85));

    const keyLight = new THREE.DirectionalLight('#ffefd1', 2.15);
    keyLight.position.set(4.5, 8.2, 6.0);
    scene.add(keyLight);

    // Warm rose-gold tree rim light from behind (looks amazing next to a Christmas tree!)
    const treeGlow = new THREE.PointLight('#ff9fc2', 1.45, 22);
    treeGlow.position.set(0, 3.6, -4.2);
    scene.add(treeGlow);

    const coolRim = new THREE.DirectionalLight('#7db6ff', 0.95);
    coolRim.position.set(-6.0, 4.5, -4.0);
    scene.add(coolRim);

    const shimmerLight = new THREE.PointLight('#ffd275', 1.35, 16);
    shimmerLight.position.set(0, 3.0, 4.2);
    scene.add(shimmerLight);

    const disposableGeos = [];
    const disposableMats = [];
    const disposableTexs = [];
    const trackGeo = (g) => (disposableGeos.push(g), g);
    const trackMat = (m) => (disposableMats.push(m), m);
    const trackTex = (t) => (disposableTexs.push(t), t);

    // Shared dark reflective hardwood floor plane
    const floorTex = trackTex(createDarkFloorTexture(THREE));
    const floorPlane = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(16, 64)),
      trackMat(new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: 0.42,
        metalness: 0.16,
        transparent: true,
        depthWrite: false,
      })),
    );
    floorPlane.rotation.x = -Math.PI / 2;
    floorPlane.position.y = 0;
    scene.add(floorPlane);

    // Shared box geometries
    const goldTrimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#e8b948', roughness: 0.24, metalness: 0.68 }));
    const bodyGeo = trackGeo(new THREE.BoxGeometry(2.15, 1.75, 2.15));
    const lidGeo = trackGeo(new THREE.BoxGeometry(2.31, 0.42, 2.31));
    const strapZGeo = trackGeo(new THREE.BoxGeometry(0.34, 1.76, 2.18));
    const strapXGeo = trackGeo(new THREE.BoxGeometry(2.18, 1.76, 0.34));
    const lidStrapZGeo = trackGeo(new THREE.BoxGeometry(0.34, 0.44, 2.34));
    const lidStrapXGeo = trackGeo(new THREE.BoxGeometry(2.34, 0.44, 0.34));
    const outerLoopGeo = trackGeo(buildBowLoopGeometry(THREE, { length: 0.88, height: 0.56, width: 0.30, thickness: 0.026 }));
    const innerLoopGeo = trackGeo(buildBowLoopGeometry(THREE, { length: 0.62, height: 0.44, width: 0.24, thickness: 0.022 }));
    const tailGeo = trackGeo(buildBowTailGeometry(THREE, { length: 0.96, width: 0.25 }));
    const knotGeo = trackGeo(new THREE.SphereGeometry(0.19, 18, 14));
    const topCordGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.012, 1.24, 8));
    const dropCordGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.011, 0.40, 8));
    const tagGeo = trackGeo(new THREE.BoxGeometry(0.98, 0.60, 0.022));
    const shadowGeo = trackGeo(new THREE.PlaneGeometry(3.75, 3.75));
    const hitGeo = trackGeo(new THREE.BoxGeometry(2.7, 2.6, 2.7));
    const hitMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));

    const themeMats = new Map();
    function getThemeMats(styleId) {
      const theme = getWrapTheme(styleId);
      if (themeMats.has(theme.id)) return themeMats.get(theme.id);
      const { map, bumpMap } = createWrappingTextures(THREE, theme);
      trackTex(map);
      trackTex(bumpMap);
      const ribbonTex = trackTex(createRibbonTexture(THREE, theme));
      const shadowTex = trackTex(createContactShadowTexture(THREE, theme.paperA));
      const glowTex = trackTex(createGlowTexture(THREE, theme.glow, false));
      const paperMat = trackMat(new THREE.MeshStandardMaterial({
        map,
        bumpMap,
        bumpScale: 0.018,
        roughness: 0.54,
        metalness: 0.06,
      }));
      const ribbonMat = trackMat(new THREE.MeshStandardMaterial({
        map: ribbonTex,
        roughness: theme.ribbonRough,
        metalness: theme.ribbonMetal,
        side: THREE.DoubleSide,
      }));
      const shadowMat = trackMat(new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        depthWrite: false,
      }));
      const entry = { theme, paperMat, ribbonMat, shadowMat, glowTex };
      themeMats.set(theme.id, entry);
      return entry;
    }

    // Build all 3D boxes standing solidly on the dark floor (y = 0)
    const boxes = items.map((item, idx) => {
      const { theme, paperMat, ribbonMat, shadowMat } = getThemeMats(item.wrapStyle);
      const anchor = new THREE.Group();
      scene.add(anchor);

      // Grounded shadow + colored floor reflection directly under the box
      const shadowDecal = new THREE.Mesh(shadowGeo, shadowMat);
      shadowDecal.rotation.x = -Math.PI / 2;
      shadowDecal.position.y = 0.012;
      anchor.add(shadowDecal);

      // Box body group (sits solidly at y = 0; gently lifts only on hover/tap!)
      const boxGroup = new THREE.Group();
      anchor.add(boxGroup);

      const body = new THREE.Mesh(bodyGeo, paperMat);
      body.position.y = 1.75 / 2;
      const strapZ = new THREE.Mesh(strapZGeo, ribbonMat);
      strapZ.position.y = 1.75 / 2;
      const strapX = new THREE.Mesh(strapXGeo, ribbonMat);
      strapX.position.y = 1.75 / 2;
      boxGroup.add(body, strapZ, strapX);

      const lidGroup = new THREE.Group();
      lidGroup.position.y = 1.62;
      boxGroup.add(lidGroup);
      lidGroup.add(
        new THREE.Mesh(lidGeo, paperMat),
        new THREE.Mesh(lidStrapZGeo, ribbonMat),
        new THREE.Mesh(lidStrapXGeo, ribbonMat),
      );

      const bow = new THREE.Group();
      bow.position.y = 0.22;
      for (let i = 0; i < 4; i++) {
        const l1 = new THREE.Mesh(outerLoopGeo, ribbonMat);
        l1.rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
        const l2 = new THREE.Mesh(innerLoopGeo, ribbonMat);
        l2.rotation.y = (i * Math.PI) / 2;
        l2.position.y = 0.03;
        bow.add(l1, l2);
      }
      const t1 = new THREE.Mesh(tailGeo, ribbonMat);
      t1.position.y = 0.04;
      t1.rotation.y = 0.52;
      const t2 = new THREE.Mesh(tailGeo, ribbonMat);
      t2.position.y = 0.04;
      t2.rotation.y = Math.PI + 0.42;
      const knot = new THREE.Mesh(knotGeo, ribbonMat);
      knot.scale.set(1.08, 0.72, 1.08);
      knot.position.y = 0.11;
      bow.add(t1, t2, knot);
      lidGroup.add(bow);

      // Hanging personalized gift tag ("FOR <Name>")
      const tagPivot = new THREE.Group();
      tagPivot.position.set(0.42, 0.24, 1.18);
      const topCord = new THREE.Mesh(topCordGeo, goldTrimMat);
      topCord.position.set(-0.21, 0.03, -0.58);
      topCord.rotation.set(Math.PI / 2, 0, -0.34);
      const dropCord = new THREE.Mesh(dropCordGeo, goldTrimMat);
      dropCord.position.set(0.04, -0.17, 0.07);
      dropCord.rotation.set(0.28, 0, -0.16);
      const tagTex = trackTex(createGiftTagTexture(THREE, item.recipientName, null, item.senderName ?? null));
      const tagFront = trackMat(new THREE.MeshStandardMaterial({ map: tagTex, roughness: 0.58 }));
      const tagBack = trackMat(new THREE.MeshStandardMaterial({ color: '#faf0da', roughness: 0.75 }));
      const tagCard = new THREE.Mesh(tagGeo, [tagBack, tagBack, tagBack, tagBack, tagFront, tagBack]);
      tagCard.position.set(0.32, -0.50, 0.14);
      tagCard.rotation.set(-0.08, 0.18, -0.22);
      tagPivot.add(topCord, dropCord, tagCard);
      lidGroup.add(tagPivot);

      // Invisible generous raycast hit box for effortless tapping on iPad
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.position.y = 1.25;
      hitMesh.userData.giftIndex = idx;
      anchor.add(hitMesh);

      // Subtle warm glow on the floor if this box is hovered (or already opened)
      const spotLight = new THREE.PointLight(theme.glow, item.opened ? 0.55 : 0.25, 6);
      spotLight.position.set(0, 1.8, 1.4);
      anchor.add(spotLight);

      return {
        idx,
        item,
        anchor,
        boxGroup,
        tagPivot,
        hitMesh,
        spotLight,
        baseRotY: 0,
        baseScale: 1,
        hoverAmt: 0,
        phase: idx * 1.65,
      };
    });

    // Ambient warm fairy sparkles floating gently above the dark floor
    const warmGlowTex = trackTex(createGlowTexture(THREE, '#ffe094', false));
    const starGlowTex = trackTex(createGlowTexture(THREE, '#ffeab0', true));
    const fairies = [];
    for (let i = 0; i < 24; i++) {
      const mat = trackMat(new THREE.SpriteMaterial({
        map: i % 3 === 0 ? starGlowTex : warmGlowTex,
        color: i % 4 === 0 ? '#ffc4dc' : '#ffe29c',
        transparent: true,
        opacity: 0.18 + (i % 4) * 0.08,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const sp = new THREE.Sprite(mat);
      const x = ((i / 24) - 0.5) * 11;
      const y = 0.4 + ((i * 0.83) % 3.6);
      const z = -2.2 + ((i * 1.37) % 3.2);
      sp.position.set(x, y, z);
      const sc = 0.16 + (i % 4) * 0.09;
      sp.scale.set(sc, sc, 1);
      scene.add(sp);
      fairies.push({ sp, baseY: y, baseX: x, phase: i * 1.2 });
    }

    // Arrange boxes naturally on the dark floor based on count & viewport aspect ratio!
    const tmpProj = new THREE.Vector3();
    let viewW = 800;
    let viewH = 560;

    function layoutBoxes() {
      const n = boxes.length;
      const aspect = viewW / Math.max(1, viewH);
      const veryNarrow = viewW < 540;

      let cols;
      if (n === 1) cols = 1;
      else if (n === 2) cols = veryNarrow ? 1 : 2;
      else if (n === 3) cols = aspect < 1.05 ? 2 : 3;
      else if (n === 4) cols = aspect > 1.55 ? 4 : 2;
      else cols = veryNarrow ? 2 : Math.min(4, Math.ceil(n / 2));

      const rows = Math.ceil(n / cols);
      const spacingX = cols === 2 ? (aspect < 1 ? 2.85 : 3.25) : (cols === 3 ? 2.95 : 2.75);
      const spacingZ = rows > 1 ? 4.4 : 3.2;

      boxes.forEach((b, i) => {
        const r = Math.floor(i / cols);
        const inRow = Math.min(cols, n - r * cols);
        const c = i - r * cols;
        // On ultra-narrow phones with 2 boxes in 1 column, stagger left/right slightly so both stay visible!
        let x = (c - (inRow - 1) / 2) * spacingX;
        if (cols === 1 && rows > 1) x = r % 2 === 0 ? -0.55 : 0.55;
        const staggerZ = rows === 1 ? (i % 2 === 0 ? 0.12 : -0.14) : (r - (rows - 1) / 2) * spacingZ;
        const naturalScale = n === 2 ? (i === 0 ? 1.04 : 0.97) : (0.96 + ((i * 7) % 3) * 0.04);
        const naturalAngle = cols === 1
          ? (x < 0 ? 0.2 : -0.24)
          : (x < -0.1 ? 0.24 : (x > 0.1 ? -0.26 : -0.14));

        b.anchor.position.set(x, 0, staggerZ);
        b.baseScale = naturalScale;
        b.anchor.scale.setScalar(naturalScale);
        b.baseRotY = naturalAngle;
        b.boxGroup.rotation.y = naturalAngle;
      });

      // Fit camera generously so boxes look HUGE on iPad Landscape & Portrait without clipping!
      const spanX = (cols - 1) * spacingX + 3.0;
      const vFov = THREE.MathUtils.degToRad(camera.fov);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const distForWidth = (spanX / 2) / Math.tan(hFov / 2);
      const targetHeight = rows === 1 ? 4.0 : 6.6;
      const distForHeight = (targetHeight / 2) / Math.tan(vFov / 2);
      const dist = Math.max(5.6, distForWidth * 1.1, distForHeight * 1.12);

      const camY = rows === 1 ? Math.max(2.35, dist * 0.34) : Math.max(5.2, dist * 0.62);
      const lookY = rows === 1 ? 0.82 : 0.45;
      camera.position.set(0, camY, dist);
      camera.lookAt(0, lookY, 0);
      camera.updateMatrixWorld();

      if (typeof onLayout === 'function') {
        const coords = boxes.map((b) => {
          // Project front-bottom floor spot right in front of each gift box!
          tmpProj.set(b.anchor.position.x, -0.05, b.anchor.position.z + 1.38 * b.baseScale);
          tmpProj.project(camera);
          return {
            idx: b.idx,
            x: (tmpProj.x * 0.5 + 0.5) * viewW,
            y: (-tmpProj.y * 0.5 + 0.5) * viewH,
          };
        });
        onLayout(coords);
      }
    }

    function resize() {
      const rect = container.getBoundingClientRect();
      viewW = Math.max(280, Math.floor(rect.width));
      viewH = Math.max(320, Math.floor(rect.height));
      renderer.setSize(viewW, viewH, false);
      camera.aspect = viewW / viewH;
      camera.updateProjectionMatrix();
      layoutBoxes();
    }

    // Raycasting for direct hover & tap on any 3D gift box!
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const hitTargets = boxes.map((b) => b.hitMesh);
    let hoveredIdx = -1;
    let externalHoverIdx = -1;
    let downX = 0;
    let downY = 0;
    let downIdx = -1;

    function pickIndex(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return -1;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitTargets, false);
      return hits.length ? hits[0].object.userData.giftIndex : -1;
    }

    const onPointerMove = (e) => {
      hoveredIdx = pickIndex(e.clientX, e.clientY);
      canvas.style.cursor = hoveredIdx >= 0 ? 'pointer' : 'default';
    };
    const onPointerLeave = () => {
      hoveredIdx = -1;
      canvas.style.cursor = 'default';
    };
    const onPointerDown = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      downX = e.clientX;
      downY = e.clientY;
      downIdx = pickIndex(e.clientX, e.clientY);
    };
    const onPointerUp = (e) => {
      if (downIdx < 0) return;
      const dist = Math.hypot(e.clientX - downX, e.clientY - downY);
      const idx = downIdx;
      downIdx = -1;
      if (dist < 18 && typeof onSelect === 'function') {
        onSelect(idx);
      }
    };

    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);

    resize();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(container);
    window.addEventListener('resize', resize);

    let destroyed = false;
    let rafId = null;
    let totalTime = 0;
    let lastTs = 0;

    function animate(ts) {
      if (destroyed) return;
      rafId = requestAnimationFrame(animate);
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016;
      lastTs = ts;
      if (document.visibilityState === 'hidden') return;
      totalTime += dt;

      // Gentle breathing Christmas light glint across ribbons & floor
      shimmerLight.position.x = Math.sin(totalTime * 0.55) * 4.5;
      treeGlow.intensity = 1.3 + Math.sin(totalTime * 1.4) * 0.25;

      if (!reduceMotion) {
        for (const f of fairies) {
          f.sp.position.y = f.baseY + Math.sin(totalTime * 0.9 + f.phase) * 0.22;
          f.sp.position.x = f.baseX + Math.cos(totalTime * 0.5 + f.phase) * 0.16;
        }
      }

      const activeHover = externalHoverIdx >= 0 ? externalHoverIdx : hoveredIdx;
      for (const b of boxes) {
        const isHov = b.idx === activeHover ? 1 : 0;
        b.hoverAmt += (isHov - b.hoverAmt) * Math.min(1, dt * 10);

        // Grounded solidly on the dark floor (y = 0); gently lifts with excitement on hover!
        b.boxGroup.position.y = b.hoverAmt * 0.16;
        const wiggle = !reduceMotion ? Math.sin(totalTime * 0.65 + b.phase) * 0.04 : 0;
        b.boxGroup.rotation.y = b.baseRotY + wiggle + b.hoverAmt * 0.12;
        b.boxGroup.rotation.z = b.hoverAmt * Math.sin(totalTime * 8) * 0.025;
        b.tagPivot.rotation.z = !reduceMotion ? Math.sin(totalTime * 2.1 + b.phase) * 0.055 : 0;
        b.spotLight.intensity = (b.item.opened ? 0.55 : 0.28) + b.hoverAmt * 1.1;
      }

      renderer.render(scene, camera);
    }

    if (reduceMotion) {
      renderer.render(scene, camera);
    } else {
      rafId = requestAnimationFrame(animate);
    }

    return {
      engine: 'webgl',
      setHoverIndex(idx) {
        externalHoverIdx = typeof idx === 'number' ? idx : -1;
      },
      destroy() {
        destroyed = true;
        if (rafId) cancelAnimationFrame(rafId);
        if (ro) ro.disconnect();
        window.removeEventListener('resize', resize);
        canvas.removeEventListener('pointermove', onPointerMove);
        canvas.removeEventListener('pointerleave', onPointerLeave);
        canvas.removeEventListener('pointerdown', onPointerDown);
        canvas.removeEventListener('pointerup', onPointerUp);
        disposableGeos.forEach((g) => g.dispose());
        disposableMats.forEach((m) => m.dispose());
        disposableTexs.forEach((t) => t.dispose());
        renderer.dispose();
      },
    };
  } catch (err) {
    console.warn('WebGL 3D floor unavailable, using CSS 3D fallback:', err);
    const wrap = document.createElement('div');
    wrap.className = 'tree-floor-fallback';
    items.forEach((item, idx) => {
      const theme = getWrapTheme(item.wrapStyle);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `css3d-stage css3d-stage--${theme.id} tree-floor-fallback__item`;
      const cube = document.createElement('div');
      cube.className = 'css3d-box';
      for (const f of ['front', 'back', 'left', 'right', 'bottom']) {
        const face = document.createElement('div');
        face.className = `css3d-face css3d-face--${f}`;
        cube.append(face);
      }
      const lid = document.createElement('div');
      lid.className = 'css3d-lid';
      const bow = document.createElement('div');
      bow.className = 'css3d-bow';
      lid.append(bow);
      cube.append(lid);
      const tag = document.createElement('div');
      tag.className = 'css3d-tag';
      tag.textContent = item.recipientName;
      btn.append(cube, tag);
      btn.addEventListener('click', () => { if (typeof onSelect === 'function') onSelect(idx); });
      wrap.append(btn);
    });
    container.replaceChildren(wrap);
    return { engine: 'css3d', setHoverIndex() {}, destroy() {} };
  }
}
