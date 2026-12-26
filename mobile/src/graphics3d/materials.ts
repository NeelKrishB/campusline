import * as THREE from 'three';

/**
 * Cross-platform Procedural PBR DataTexture & Contact-Shadow Library (Zero DOM / Zero Network).
 * All textures use raw RGBA8 Uint8Array buffers (`UnsignedByteType`, `flipY = false`, power-of-two)
 * so Albedo, Normal, Roughness, Metalness, Baked Ambient Occlusion, Soft Contact Shadows, and
 * Selective Bloom Halos work identically on iOS 27 (expo-gl OpenGL ES 3.0), Android, and Web.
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
  opts?: {
    repeatX?: number;
    repeatY?: number;
    isColor?: boolean;
    clamp?: boolean;
    generateMipmaps?: boolean;
  }
): THREE.DataTexture {
  const repeatX = opts?.repeatX ?? 1;
  const repeatY = opts?.repeatY ?? 1;
  const isColor = opts?.isColor ?? true;
  const clamp = opts?.clamp ?? false;
  const genMips = opts?.generateMipmaps ?? !clamp;

  const cacheKey = `${key}_${size}_${repeatX}_${repeatY}_${clamp ? 'c' : 'r'}`;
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
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.flipY = false;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = genMips;
  tex.minFilter = genMips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  textureCache.set(cacheKey, tex);
  return tex;
}

function heightToNormal(
  u: number,
  v: number,
  size: number,
  strength: number,
  heightFn: (a: number, b: number) => number
): [number, number, number, number] {
  const eps = 1 / size;
  const dx = (heightFn(u + eps, v) - heightFn(u - eps, v)) * strength;
  const dy = (heightFn(u, v + eps) - heightFn(u, v - eps)) * strength;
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
}

// ===========================================================================
// 1. ALBEDO / DIFFUSE TEXTURES
// ===========================================================================

/** Rich walnut / mahogany counter wood grain texture */
export function getWalnutWoodTexture(repeatX = 2, repeatY = 1): THREE.DataTexture {
  return makeCachedDataTexture(
    'walnut_wood',
    128,
    (_x, _y, u, v) => {
      const n = fbm(u * 10, v * 3.5, 3);
      const ring = Math.sin((v * 26 + n * 5.2) * Math.PI) * 0.5 + 0.5;
      const grain = 0.72 + ring * 0.28 + (hash2(_x, _y) - 0.5) * 0.05;
      return [108 * grain, 58 * grain, 30 * grain, 255];
    },
    { repeatX, repeatY, isColor: true }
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
        const base = 42 + vein * 42;
        return [base * 1.04, base * 0.98, base * 1.08, 255];
      }
      const base = 216 + vein * 34;
      return [base, base * 0.95, base * 0.86, 255];
    },
    { repeatX, repeatY, isColor: true }
  );
}

/** Stone / architectural concrete station platform pavers with subtle grout lines & weathering */
export function getPlatformConcreteTexture(isDark: boolean, repeatX = 6, repeatY = 12): THREE.DataTexture {
  return makeCachedDataTexture(
    isDark ? 'concrete_dark' : 'concrete_light',
    128,
    (x, y, u, v) => {
      const speckle = fbm(u * 18, v * 18, 3);
      const wear = fbm(u * 4, v * 4, 2);
      const isGrout = x % 64 < 2 || y % 64 < 2;
      const base = isDark ? 46 + speckle * 22 + wear * 10 : 186 + speckle * 26 + wear * 10;
      const f = isGrout ? 0.62 : 1.0;
      return [base * f, base * 0.96 * f, base * 0.90 * f, 255];
    },
    { repeatX, repeatY, isColor: true }
  );
}

/** City building facade window grid (rich warm golden-amber windows at night, heritage glazing by day) */
export function getBuildingFacadeTexture(isDark: boolean, repeatX = 2, repeatY = 4): THREE.DataTexture {
  return makeCachedDataTexture(
    isDark ? 'facade_night_gold_v2' : 'facade_day_v2',
    128,
    (x, y) => {
      const col = Math.floor(x / 16);
      const row = Math.floor(y / 16);
      const lx = x % 16;
      const ly = y % 16;
      const inWin = lx >= 3 && lx <= 12 && ly >= 4 && ly <= 13;
      if (!inWin) {
        return isDark ? [18, 26, 44, 255] : [196, 184, 165, 255];
      }
      const litChance = hash2(col * 3.1 + 7, row * 5.7 + 13);
      const warmth = hash2(col * 9.3 + 2, row * 2.1 + 5);
      if (isDark) {
        if (litChance > 0.36) {
          // Rich honey-gold, warm champagne, and soft amber interior glow
          const bright = 0.78 + litChance * 0.22;
          const r = (255 - warmth * 12) * bright;
          const g = (206 - warmth * 34) * bright;
          const b = (106 - warmth * 36) * bright;
          return [r, g, b, 255];
        }
        return [14, 24, 46, 255];
      }
      const tint = 0.85 + litChance * 0.15;
      return [120 * tint, 156 * tint, 188 * tint, 255];
    },
    { repeatX, repeatY, isColor: true }
  );
}

/** Crisp cream parchment / boarding ticket paper texture with gold trim */
export function getTicketPaperTexture(): THREE.DataTexture {
  return makeCachedDataTexture(
    'ticket_paper',
    64,
    (x, y, u, v) => {
      const fiber = fbm(u * 24, v * 24, 2) * 14;
      const border = x < 4 || x > 59 || y < 4 || y > 59;
      if (border) return [224, 168, 56, 255];
      const headerBand = y > 46 && y < 56;
      if (headerBand) return [18, 42, 82, 255];
      return [248 - fiber, 238 - fiber, 208 - fiber, 255];
    },
    { repeatX: 1, repeatY: 1, isColor: true }
  );
}

// ===========================================================================
// 2. NORMAL MAPS (Fine Surface Micro-Geometry without High Poly Counts)
// ===========================================================================

/** Brushed structural metal + subtle bolt/seam grooves for London Eye steel, spokes & train hull */
export function getBrushedMetalNormalTexture(repeatX = 3, repeatY = 3): THREE.DataTexture {
  return makeCachedDataTexture(
    'metal_brushed_normal',
    128,
    (_x, _y, u, v) =>
      heightToNormal(u, v, 128, 1.35, (a, b) => {
        const streak = fbm(a * 4.0, b * 36.0, 3) * 0.45;
        const seam = Math.abs(((b * 4) % 1) - 0.5) < 0.03 ? -0.35 : 0;
        const rivetCellX = (a * 8) % 1;
        const rivetCellY = (b * 4) % 1;
        const dx = rivetCellX - 0.5;
        const dy = rivetCellY - 0.14;
        const rivet = dx * dx + dy * dy < 0.012 ? 0.45 : 0;
        return streak + seam + rivet;
      }),
    { repeatX, repeatY, isColor: false }
  );
}

/** Architectural concrete paver relief & weathered surface grain normal map */
export function getConcreteNormalTexture(repeatX = 6, repeatY = 12): THREE.DataTexture {
  return makeCachedDataTexture(
    'concrete_normal',
    128,
    (_x, _y, u, v) =>
      heightToNormal(u, v, 128, 1.5, (a, b) => {
        const gx = Math.min((a * 2) % 1, 1 - ((a * 2) % 1));
        const gy = Math.min((b * 2) % 1, 1 - ((b * 2) % 1));
        const grout = gx < 0.025 || gy < 0.025 ? -0.45 : 0;
        return fbm(a * 22, b * 22, 3) * 0.55 + grout;
      }),
    { repeatX, repeatY, isColor: false }
  );
}

/** Fine walnut / mahogany grain relief normal map for ticket office & carriage wood */
export function getWoodNormalTexture(repeatX = 2, repeatY = 1): THREE.DataTexture {
  return makeCachedDataTexture(
    'wood_normal',
    128,
    (_x, _y, u, v) =>
      heightToNormal(u, v, 128, 1.1, (a, b) => {
        const n = fbm(a * 10, b * 3.5, 3);
        return Math.sin((b * 26 + n * 5.2) * Math.PI) * 0.35 + fbm(a * 28, b * 6, 2) * 0.25;
      }),
    { repeatX, repeatY, isColor: false }
  );
}

/** Recessed window mullions & stone masonry facade normal map */
export function getBuildingNormalTexture(repeatX = 2, repeatY = 4): THREE.DataTexture {
  return makeCachedDataTexture(
    'building_normal',
    128,
    (_x, _y, u, v) =>
      heightToNormal(u, v, 128, 1.4, (a, b) => {
        const lx = (a * 8) % 1;
        const ly = (b * 8) % 1;
        const inWin = lx >= 0.18 && lx <= 0.80 && ly >= 0.24 && ly <= 0.82;
        return (inWin ? -0.55 : 0.12) + fbm(a * 16, b * 16, 2) * 0.15;
      }),
    { repeatX, repeatY, isColor: false }
  );
}

/** Thames water ripple normal map (tangent-space RGB normals) */
export function getWaterNormalTexture(repeatX = 12, repeatY = 12): THREE.DataTexture {
  return makeCachedDataTexture(
    'water_normal',
    128,
    (_x, _y, u, v) =>
      heightToNormal(u, v, 128, 1.9, (a, b) =>
        Math.sin(a * Math.PI * 10 + b * Math.PI * 4) * 0.35 +
        Math.cos(a * Math.PI * 6 - b * Math.PI * 14) * 0.35 +
        fbm(a * 14, b * 14, 3) * 0.65
      ),
    { repeatX, repeatY, isColor: false }
  );
}

// ===========================================================================
// 3. ROUGHNESS & METALNESS MAPS (Material Micro-Variation)
// ===========================================================================

/** Brushed champagne-gold / metallic roughness variation (0.14 - 0.34) */
export function getBrushedMetalRoughnessTexture(repeatX = 3, repeatY = 3): THREE.DataTexture {
  return makeCachedDataTexture(
    'metal_roughness',
    128,
    (_x, _y, u, v) => {
      const brush = fbm(u * 6, v * 34, 3);
      const patina = fbm(u * 4, v * 4, 2);
      const rough = 0.14 + brush * 0.14 + patina * 0.08;
      const c = Math.round(Math.min(1, Math.max(0.08, rough)) * 255);
      return [c, c, c, 255];
    },
    { repeatX, repeatY, isColor: false }
  );
}

/** Architectural metalness variation map (differentiates polished steel/gold ribs vs matte joints) */
export function getArchitecturalMetalnessTexture(repeatX = 3, repeatY = 3): THREE.DataTexture {
  return makeCachedDataTexture(
    'arch_metalness',
    128,
    (_x, _y, u, v) => {
      const seam = Math.abs(((v * 4) % 1) - 0.5) < 0.04 ? 0.58 : 0.92;
      const micro = (fbm(u * 10, v * 10, 2) - 0.5) * 0.12;
      const m = Math.min(0.98, Math.max(0.45, seam + micro));
      const c = Math.round(m * 255);
      return [c, c, c, 255];
    },
    { repeatX, repeatY, isColor: false }
  );
}

/** Worn concrete roughness map (foot-polished paths vs matte stone pavers: 0.55 - 0.92) */
export function getConcreteRoughnessTexture(repeatX = 6, repeatY = 12): THREE.DataTexture {
  return makeCachedDataTexture(
    'concrete_roughness',
    128,
    (x, y, u, v) => {
      const isGrout = x % 64 < 2 || y % 64 < 2;
      const wear = fbm(u * 8, v * 8, 3);
      const r = isGrout ? 0.94 : 0.58 + wear * 0.30;
      const c = Math.round(r * 255);
      return [c, c, c, 255];
    },
    { repeatX, repeatY, isColor: false }
  );
}

/** Subtle architectural glass roughness imperfection map (0.04 - 0.14) */
export function getGlassRoughnessTexture(): THREE.DataTexture {
  return makeCachedDataTexture(
    'glass_roughness',
    64,
    (_x, _y, u, v) => {
      const haze = fbm(u * 7, v * 7, 3);
      const r = 0.04 + haze * 0.10;
      const c = Math.round(r * 255);
      return [c, c, c, 255];
    },
    { repeatX: 1, repeatY: 1, isColor: false }
  );
}

// ===========================================================================
// 4. BAKED AMBIENT OCCLUSION (AO), SOFT CONTACT SHADOWS & BLOOM HALOS
// ===========================================================================

/** Precomputed seam & corner ambient occlusion map (bright center, soft natural contact darkening at borders) */
export function getBakedCornerAoTexture(): THREE.DataTexture {
  return makeCachedDataTexture(
    'baked_corner_ao',
    64,
    (_x, _y, u, v) => {
      const edgeX = Math.min(u, 1 - u);
      const edgeY = Math.min(v, 1 - v);
      const edge = Math.min(edgeX, edgeY);
      const ao = 0.56 + 0.44 * Math.min(1, edge / 0.16);
      const micro = (fbm(u * 10, v * 10, 2) - 0.5) * 0.05;
      const c = Math.round(Math.min(1, Math.max(0.45, ao + micro)) * 255);
      return [c, c, c, 255];
    },
    { repeatX: 1, repeatY: 1, isColor: false, clamp: true }
  );
}

/** Smooth radial Gaussian contact shadow alpha texture (native-safe grounded shadow without shadow FBOs!) */
export function getSoftContactShadowTexture(): THREE.DataTexture {
  return makeCachedDataTexture(
    'soft_contact_shadow',
    64,
    (_x, _y, u, v) => {
      const dx = (u - 0.5) * 2;
      const dy = (v - 0.5) * 2;
      const r2 = dx * dx + dy * dy;
      const alpha = r2 >= 1 ? 0 : Math.pow(1 - r2, 2.2) * 0.72;
      return [6, 10, 22, Math.round(alpha * 255)];
    },
    { clamp: true, isColor: true, generateMipmaps: false }
  );
}

/** Smooth inverse-square selective additive bloom halo texture for lights, sun glow, and rim bulbs */
export function getAdditiveGlowTexture(): THREE.DataTexture {
  return makeCachedDataTexture(
    'additive_bloom_halo',
    64,
    (_x, _y, u, v) => {
      const dx = (u - 0.5) * 2;
      const dy = (v - 0.5) * 2;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist >= 1) return [0, 0, 0, 0];
      const core = Math.exp(-dist * dist * 8.5);
      const halo = Math.pow(Math.max(0, 1 - dist), 2.6) * 0.55;
      const inten = Math.min(1, core + halo);
      const c = Math.round(inten * 255);
      return [c, c, c, c];
    },
    { clamp: true, isColor: true, generateMipmaps: false }
  );
}

// ===========================================================================
// 5. GEOMETRY & CONTACT-SHADOW HELPERS
// ===========================================================================

/** Copies `uv` to `uv1` on a BufferGeometry so Three.js `aoMap` renders with zero missing-UV warnings */
export function ensureUv2<T extends THREE.BufferGeometry>(geo: T): T {
  if (geo.attributes.uv && !geo.attributes.uv1) {
    geo.setAttribute('uv1', geo.attributes.uv);
  }
  return geo;
}

/** Creates a grounded soft contact-shadow decal plane resting cleanly above any horizontal surface */
export function createContactShadowMesh(
  width: number,
  depth: number,
  opacity = 0.52
): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    map: getSoftContactShadowTexture(),
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), mat);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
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
