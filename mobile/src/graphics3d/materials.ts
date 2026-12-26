import * as THREE from 'three';

/**
 * Cross-platform Procedural PBR DataTexture Library (Zero DOM / Zero Network).
 * Uses raw RGBA Uint8Array buffers via THREE.DataTexture so textures work identically
 * on iOS (expo-gl), Android (expo-gl), Desktop Web, and Mobile Web.
 */

const textureCache = new Map<string, THREE.DataTexture>();

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number, octaves = 3): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += smoothNoise(x * freq, y * freq) * amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function makeCachedDataTexture(
  key: string,
  size: number,
  fillPixel: (x: number, y: number, u: number, v: number) => [number, number, number, number],
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.DataTexture {
  const cacheKey = `${key}_${size}_${repeatX}_${repeatY}`;
  const hit = textureCache.get(cacheKey);
  if (hit) return hit;

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const [r, g, b, a] = fillPixel(x, y, x / size, y / size);
      data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(a)));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.flipY = false;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  textureCache.set(cacheKey, tex);
  return tex;
}

/** Rich walnut / mahogany counter wood grain texture */
export function getWalnutWoodTexture(repeatX = 2, repeatY = 1): THREE.DataTexture {
  return makeCachedDataTexture(
    'walnut_wood',
    128,
    (_x, _y, u, v) => {
      const n = fbm(u * 10, v * 3.5, 3);
      const ring = Math.sin((v * 26 + n * 5.2) * Math.PI) * 0.5 + 0.5;
      const grain = 0.72 + ring * 0.28 + (hash2(_x, _y) - 0.5) * 0.05;
      return [98 * grain, 54 * grain, 28 * grain, 255];
    },
    repeatX,
    repeatY,
    true
  );
}

/** Cream & warm-gold veined station marble counter top */
export function getMarbleTexture(isDark: boolean, repeatX = 2, repeatY = 2): THREE.DataTexture {
  return makeCachedDataTexture(
    isDark ? 'marble_dark' : 'marble_light',
    128,
    (_x, _y, u, v) => {
      const turb = fbm(u * 6, v * 6, 4);
      const vein = Math.pow(Math.abs(Math.sin((u * 4 + v * 3 + turb * 3.2) * Math.PI)), 0.35);
      if (isDark) {
        const base = 36 + vein * 34;
        return [base * 0.95, base * 1.0, base * 1.18, 255];
      }
      const base = 212 + vein * 36;
      return [base, base * 0.96, base * 0.89, 255];
    },
    repeatX,
    repeatY,
    true
  );
}

/** Stone / architectural concrete station platform pavers with subtle grout lines */
export function getPlatformConcreteTexture(isDark: boolean, repeatX = 6, repeatY = 12): THREE.DataTexture {
  return makeCachedDataTexture(
    isDark ? 'concrete_dark' : 'concrete_light',
    128,
    (x, y, u, v) => {
      const speckle = fbm(u * 18, v * 18, 3);
      const isGrout = x % 64 < 2 || y % 64 < 2;
      const base = isDark ? 48 + speckle * 24 : 186 + speckle * 28;
      const f = isGrout ? 0.68 : 1.0;
      return [base * f, base * 0.97 * f, base * 0.92 * f, 255];
    },
    repeatX,
    repeatY,
    true
  );
}

/** Thames water ripple normal map (tangent-space RGB normals) */
export function getWaterNormalTexture(repeatX = 12, repeatY = 12): THREE.DataTexture {
  return makeCachedDataTexture(
    'water_normal',
    128,
    (_x, _y, u, v) => {
      const eps = 1 / 128;
      const h = (a: number, b: number) =>
        Math.sin(a * Math.PI * 10 + b * Math.PI * 4) * 0.35 +
        Math.cos(a * Math.PI * 6 - b * Math.PI * 14) * 0.35 +
        fbm(a * 14, b * 14, 3) * 0.6;
      const dx = (h(u + eps, v) - h(u - eps, v)) * 1.8;
      const dy = (h(u, v + eps) - h(u, v - eps)) * 1.8;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      return [
        (nx * invLen * 0.5 + 0.5) * 255,
        (ny * invLen * 0.5 + 0.5) * 255,
        (nz * invLen * 0.5 + 0.5) * 255,
        255,
      ];
    },
    repeatX,
    repeatY,
    false
  );
}

/** City building facade window grid (emissive warm windows at night, architectural glazing by day) */
export function getBuildingFacadeTexture(isDark: boolean, repeatX = 2, repeatY = 4): THREE.DataTexture {
  return makeCachedDataTexture(
    isDark ? 'facade_night' : 'facade_day',
    128,
    (x, y) => {
      const col = Math.floor(x / 16);
      const row = Math.floor(y / 16);
      const lx = x % 16;
      const ly = y % 16;
      const inWin = lx >= 3 && lx <= 12 && ly >= 4 && ly <= 13;
      if (!inWin) {
        return isDark ? [24, 32, 48, 255] : [188, 178, 162, 255];
      }
      const litChance = hash2(col * 3.1 + 7, row * 5.7 + 13);
      if (isDark) {
        if (litChance > 0.44) {
          const warm = 0.8 + litChance * 0.2;
          return [252 * warm, 212 * warm, 128 * warm, 255];
        }
        return [16, 28, 50, 255];
      }
      // Daylight reflective office/heritage glazing
      const tint = 0.85 + litChance * 0.15;
      return [112 * tint, 152 * tint, 184 * tint, 255];
    },
    repeatX,
    repeatY,
    true
  );
}

/** Crisp cream parchment / boarding ticket paper texture */
export function getTicketPaperTexture(): THREE.DataTexture {
  return makeCachedDataTexture(
    'ticket_paper',
    64,
    (x, y, u, v) => {
      const fiber = fbm(u * 24, v * 24, 2) * 14;
      const border = x < 4 || x > 59 || y < 4 || y > 59;
      if (border) return [218, 162, 54, 255];
      const headerBand = y > 46 && y < 56;
      if (headerBand) return [18, 42, 82, 255];
      return [246 - fiber, 236 - fiber, 206 - fiber, 255];
    },
    1,
    1,
    true
  );
}

/** Helper to safely dispose a Three.js object subtree without disposing shared cached DataTextures */
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        m.dispose();
      }
    }
  });
}
