/**
 * proceduralTextures.ts — Phase 2.5 look-kit textures, all drawn in-code on
 * <canvas> (zero downloads, zero remote hosts). Deterministic PRNG so every
 * screenshot run paints identical cobbles/windows.
 */
import * as THREE from "three";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return [c, c.getContext("2d")!];
}

function finish(c: HTMLCanvasElement, repeat: [number, number] = [1, 1], srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function shade(hex: string, k: number): string {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, k);
  return `#${c.getHexString()}`;
}

/** Staggered rounded cobblestones with dark grout and per-stone tint jitter. */
export function makeCobbleTexture(repeat: [number, number] = [6, 6]): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = canvas(S, S);
  const rnd = mulberry32(7);
  ctx.fillStyle = "#4a443d";
  ctx.fillRect(0, 0, S, S);
  const rows = 10, cols = 8;
  const ch = S / rows, cw = S / cols;
  const palette = ["#9b9183", "#a59a8a", "#8c8377", "#b0a493", "#968b7c", "#a89d8f"];
  for (let r = 0; r < rows; r++) {
    for (let k = -1; k < cols + 1; k++) {
      const x = k * cw + (r % 2 ? cw / 2 : 0) + 3;
      const y = r * ch + 3;
      const w = cw - 6, h = ch - 6;
      const base = palette[Math.floor(rnd() * palette.length)]!;
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, shade(base, 0.06));
      g.addColorStop(1, shade(base, -0.08));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 9);
      ctx.fill();
      // speckle
      for (let s = 0; s < 6; s++) {
        ctx.fillStyle = `rgba(0,0,0,${0.06 + rnd() * 0.08})`;
        ctx.fillRect(x + rnd() * w, y + rnd() * h, 2, 2);
      }
    }
  }
  return finish(c, repeat);
}

/** Mowed-stripe grass with blade speckle. */
export function makeGrassTexture(repeat: [number, number] = [4, 4]): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = canvas(S, S);
  const rnd = mulberry32(11);
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = i % 2 ? "#4f8f3a" : "#5a9c42";
    ctx.fillRect(0, (i * S) / 8, S, S / 8);
  }
  for (let i = 0; i < 2600; i++) {
    const g = 90 + Math.floor(rnd() * 70);
    ctx.fillStyle = `rgba(${30 + Math.floor(rnd() * 40)},${g},${20 + Math.floor(rnd() * 30)},0.55)`;
    ctx.fillRect(rnd() * S, rnd() * S, 1.5, 3);
  }
  return finish(c, repeat);
}

/** Concrete curb / sidewalk slab texture. */
export function makeConcreteTexture(repeat: [number, number] = [8, 1]): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const rnd = mulberry32(23);
  ctx.fillStyle = "#c9c3b6";
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.08})`;
    ctx.fillRect(rnd() * S, rnd() * S, 2, 2);
  }
  ctx.strokeStyle = "rgba(60,55,50,0.45)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, S - 2, S - 2);
  return finish(c, repeat);
}

/** Asphalt with a dashed yellow centre line running along +U. */
export function makeAsphaltTexture(repeat: [number, number] = [10, 1]): THREE.CanvasTexture {
  const W = 256, H = 128;
  const [c, ctx] = canvas(W, H);
  const rnd = mulberry32(31);
  ctx.fillStyle = "#38383d";
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 1400; i++) {
    const v = 40 + Math.floor(rnd() * 40);
    ctx.fillStyle = `rgba(${v},${v},${v + 4},0.6)`;
    ctx.fillRect(rnd() * W, rnd() * H, 2, 2);
  }
  ctx.fillStyle = "#f2c230";
  ctx.fillRect(20, H / 2 - 3, 120, 6);
  ctx.fillStyle = "rgba(240,240,240,0.7)";
  ctx.fillRect(0, 6, W, 3);
  ctx.fillRect(0, H - 9, W, 3);
  return finish(c, repeat);
}

/** Facade with a grid of windows, ~45% lit warm, rest cool-dark. */
export function makeWindowTexture(seed = 5, cols = 6, rows = 14): THREE.CanvasTexture {
  const W = 128, H = 256;
  const [c, ctx] = canvas(W, H);
  const rnd = mulberry32(seed);
  ctx.fillStyle = "#1d1f2c";
  ctx.fillRect(0, 0, W, H);
  const cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) {
    for (let k = 0; k < cols; k++) {
      const lit = rnd() < 0.45;
      ctx.fillStyle = lit
        ? ["#ffd27a", "#ffe6a8", "#ffbf5e"][Math.floor(rnd() * 3)]!
        : "#2c3448";
      ctx.fillRect(k * cw + 3, r * ch + 3, cw - 6, ch - 6);
    }
  }
  return finish(c, [1, 1]);
}

/** Soft radial glow sprite (additive). */
let glowCache: THREE.CanvasTexture | null = null;
export function getGlowTexture(): THREE.CanvasTexture {
  if (glowCache) return glowCache;
  const S = 128;
  const [c, ctx] = canvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.55)");
  g.addColorStop(0.6, "rgba(255,255,255,0.12)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  glowCache = finish(c, [1, 1]);
  return glowCache;
}

/** Vertical fade (opaque at bottom → transparent at top) for beams/coronas. */
let beamCache: THREE.CanvasTexture | null = null;
export function getBeamTexture(): THREE.CanvasTexture {
  if (beamCache) return beamCache;
  const [c, ctx] = canvas(4, 128);
  const g = ctx.createLinearGradient(0, 128, 0, 0);
  g.addColorStop(0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.35, "rgba(255,255,255,0.45)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 128);
  beamCache = finish(c, [1, 1]);
  beamCache.wrapS = THREE.ClampToEdgeWrapping;
  beamCache.wrapT = THREE.ClampToEdgeWrapping;
  return beamCache;
}

/** Crisp chess board: 8x8 with subtle grain + inner bevel lines (1024 px). */
export function makeBoardTexture(light = "#f0e6cf", dark = "#8a5a3c"): THREE.CanvasTexture {
  const S = 1024;
  const [c, ctx] = canvas(S, S);
  const rnd = mulberry32(41);
  const cell = S / 8;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const isLight = (x + y) % 2 === 0;
      ctx.fillStyle = isLight ? light : dark;
      ctx.fillRect(x * cell, y * cell, cell, cell);
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = isLight ? "rgba(120,90,50,0.05)" : "rgba(30,15,5,0.10)";
        ctx.fillRect(x * cell, y * cell + rnd() * cell, cell, 1 + rnd() * 2);
      }
      ctx.strokeStyle = isLight ? "rgba(255,255,255,0.55)" : "rgba(0,0,0,0.25)";
      ctx.lineWidth = 3;
      ctx.strokeRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4);
    }
  }
  const t = finish(c, [1, 1]);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 8;
  return t;
}
