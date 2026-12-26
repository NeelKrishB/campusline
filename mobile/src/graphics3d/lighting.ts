import * as THREE from 'three';
import { createBloomHaloSprite } from './shaders';

export interface DayNightLightRig {
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  skyMesh: THREE.Mesh;
  starsPoints: THREE.Points;
  sunHalo: THREE.Sprite;
  /** Current smoothly interpolated 0 (Day) .. 1 (Night) blend factor */
  getNightMix: () => number;
  /** Advances smooth Day/Night atmospheric interpolation each frame */
  tick: (dt: number, renderer: THREE.WebGLRenderer) => number;
  updateTheme: (isDark: boolean, renderer: THREE.WebGLRenderer) => void;
  dispose: () => void;
}

// Cached CPU pixel buffers for Day & Night CubeUV environment maps (336x64 RGBA8 = 86 KB each)
let cachedDayCubeUvBytes: Uint8Array | null = null;
let cachedNightCubeUvBytes: Uint8Array | null = null;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates our signature warm champagne-gold cinematic London sky + sun/moon + golden city horizon
 * + shimmering Thames bounce radiance for any unit reflection direction and roughness blur (0..1).
 *
 * NIGHT MODE restores CampusLine's signature warm golden/champagne vs deep midnight-navy contrast:
 * - Deep velvet midnight-navy zenith
 * - Rich warm amber-gold & honey-champagne London horizon glow reflecting off metal & glass
 * - Warm champagne highlight lobe + golden Thames bounce below
 *
 * DAY MODE keeps the wheel gleaming warmly in crisp golden sunlight against a clear blue London sky.
 */
function sampleSkyRadiance(
  dx: number,
  dy: number,
  dz: number,
  blur: number,
  isDark: boolean
): [number, number, number] {
  const sx = isDark ? 0.42 : 0.56;
  const sy = isDark ? 0.54 : 0.64;
  const sz = isDark ? 0.58 : -0.52;
  const invSLen = 1 / Math.sqrt(sx * sx + sy * sy + sz * sz);
  const sunDot = Math.max(0, dx * sx * invSLen + dy * sy * invSLen + dz * sz * invSLen);

  // Secondary golden London skyline lobe on the opposite horizon
  const gx = -0.45;
  const gy = 0.08;
  const gz = -0.68;
  const invGLen = 1 / Math.sqrt(gx * gx + gy * gy + gz * gz);
  const goldLobe = Math.max(0, dx * gx * invGLen + dy * gy * invGLen + dz * gz * invGLen);

  const effY = lerp(dy, dy * 0.42 + 0.10, blur * 0.70);

  let r: number;
  let g: number;
  let b: number;

  if (isDark) {
    // Deep midnight-navy sky contrasting richly with a radiant champagne-gold London horizon!
    if (effY >= 0) {
      const midT = smoothstep(0.0, 0.34, effY);
      const topT = smoothstep(0.24, 0.85, effY);
      r = lerp(lerp(0.86, 0.14, midT), 0.03, topT);
      g = lerp(lerp(0.56, 0.17, midT), 0.06, topT);
      b = lerp(lerp(0.22, 0.32, midT), 0.18, topT);
    } else {
      // Shimmering warm amber river reflection bounce from the Thames below!
      const groundT = smoothstep(0.0, -0.52, effY);
      r = lerp(0.76, 0.14, groundT);
      g = lerp(0.48, 0.09, groundT);
      b = lerp(0.18, 0.12, groundT);
    }

    // Warm golden architectural key reflection lobe + champagne horizon band
    const keyPow = lerp(34, 2.8, blur);
    const keySpec = Math.pow(sunDot, keyPow) * lerp(1.05, 0.42, blur);
    const cityGlow = Math.pow(goldLobe, lerp(8, 2.0, blur)) * lerp(0.78, 0.36, blur);
    const horizonGold =
      Math.exp(-Math.pow((dy + 0.02) / lerp(0.18, 0.48, blur), 2)) * lerp(0.72, 0.34, blur);

    r += keySpec * 1.0 + cityGlow * 0.96 + horizonGold * 0.98;
    g += keySpec * 0.78 + cityGlow * 0.66 + horizonGold * 0.64;
    b += keySpec * 0.38 + cityGlow * 0.24 + horizonGold * 0.20;
  } else {
    // Natural crisp London daylight sky with warm golden sunlit horizon & champagne highlights
    if (effY >= 0) {
      const midT = smoothstep(0.0, 0.30, effY);
      const topT = smoothstep(0.22, 0.88, effY);
      r = lerp(lerp(1.0, 0.50, midT), 0.17, topT);
      g = lerp(lerp(0.89, 0.77, midT), 0.48, topT);
      b = lerp(lerp(0.66, 0.95, midT), 0.82, topT);
    } else {
      const groundT = smoothstep(0.0, -0.52, effY);
      r = lerp(0.90, 0.28, groundT);
      g = lerp(0.82, 0.38, groundT);
      b = lerp(0.64, 0.50, groundT);
    }

    // Warm sunlit golden disc & atmospheric daylight wrap
    const sunPow = lerp(52, 2.8, blur);
    const sunSpec = Math.pow(sunDot, sunPow) * lerp(1.05, 0.36, blur);
    const warmHorizon =
      Math.exp(-Math.pow((dy - 0.02) / lerp(0.20, 0.46, blur), 2)) * lerp(0.28, 0.16, blur);
    r += sunSpec * 1.0 + warmHorizon * 1.0;
    g += sunSpec * 0.92 + warmHorizon * 0.84;
    b += sunSpec * 0.72 + warmHorizon * 0.52;
  }

  return [clamp01(r), clamp01(g), clamp01(b)];
}

/**
 * Generates raw RGBA8 pixels formatted in Three.js's exact `CubeUVReflectionMapping` atlas layout
 * (maxMip = 4 -> 336x64: 7 roughness filter columns x 6 16x16 faces with 1px clamped border).
 *
 * Zero `PMREMGenerator`, zero `HalfFloatType`, zero `EXT_color_buffer_float`, zero FBOs.
 */
function buildCubeUvPixelBuffer(isDark: boolean): Uint8Array {
  if (isDark && cachedNightCubeUvBytes) return cachedNightCubeUvBytes;
  if (!isDark && cachedDayCubeUvBytes) return cachedDayCubeUvBytes;

  const FACE_SIZE = 16;
  const WIDTH = 3 * 7 * FACE_SIZE; // 336
  const HEIGHT = 4 * FACE_SIZE; // 64
  const data = new Uint8Array(WIDTH * HEIGHT * 4);

  const [ambR, ambG, ambB] = sampleSkyRadiance(0, 0.18, 0, 1.0, isDark);
  const ambR8 = Math.round(ambR * 255);
  const ambG8 = Math.round(ambG * 255);
  const ambB8 = Math.round(ambB * 255);
  for (let i = 0; i < WIDTH * HEIGHT; i++) {
    const o = i * 4;
    data[o] = ambR8;
    data[o + 1] = ambG8;
    data[o + 2] = ambB8;
    data[o + 3] = 255;
  }

  for (let filterInt = 0; filterInt < 7; filterInt++) {
    const blur = filterInt / 6;
    const colBaseX = filterInt * 3 * FACE_SIZE;

    for (let face = 0; face < 6; face++) {
      const faceCol = face % 3;
      const faceRow = face > 2 ? 1 : 0;
      const x0 = colBaseX + faceCol * FACE_SIZE;
      const y0 = faceRow * FACE_SIZE;

      for (let ly = 0; ly < FACE_SIZE; ly++) {
        const v = Math.max(-1, Math.min(1, ((ly - 1) / (FACE_SIZE - 2)) * 2 - 1));
        for (let lx = 0; lx < FACE_SIZE; lx++) {
          const u = Math.max(-1, Math.min(1, ((lx - 1) / (FACE_SIZE - 2)) * 2 - 1));

          let dx = 0;
          let dy = 0;
          let dz = 0;
          switch (face) {
            case 0:
              dx = 1;
              dy = v;
              dz = u;
              break;
            case 1:
              dx = -u;
              dy = 1;
              dz = -v;
              break;
            case 2:
              dx = -u;
              dy = v;
              dz = 1;
              break;
            case 3:
              dx = -1;
              dy = v;
              dz = -u;
              break;
            case 4:
              dx = -u;
              dy = -1;
              dz = v;
              break;
            default:
              dx = u;
              dy = v;
              dz = -1;
              break;
          }

          const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
          const [r, g, b] = sampleSkyRadiance(dx * invLen, dy * invLen, dz * invLen, blur, isDark);

          const px = x0 + lx;
          const py = y0 + ly;
          const off = (py * WIDTH + px) * 4;
          data[off] = Math.round(r * 255);
          data[off + 1] = Math.round(g * 255);
          data[off + 2] = Math.round(b * 255);
          data[off + 3] = 255;
        }
      }
    }
  }

  if (isDark) {
    cachedNightCubeUvBytes = data;
  } else {
    cachedDayCubeUvBytes = data;
  }
  return data;
}

/**
 * Generates an offline, extension-free procedural PBR IBL Environment Map (`CubeUVReflectionMapping`)
 * backed by `THREE.UnsignedByteType` (`GL_RGBA8`).
 */
export function buildProceduralEnvMap(
  _renderer: THREE.WebGLRenderer,
  isDark: boolean
): THREE.Texture {
  const bytes = buildCubeUvPixelBuffer(isDark);
  const tex = new THREE.DataTexture(bytes, 336, 64, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.mapping = THREE.CubeUVReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Installs CampusLine's signature Day/Night cinematic lighting rig with:
 * - Atmospheric gradient sky dome + controlled Day Mode solar bloom halo
 * - Deep midnight-navy sky + starfield + warm golden champagne key/rim lighting in Night Mode
 * - Smooth per-frame Day ↔ Night interpolation (`tick(dt, renderer)`)
 * - Deliberate ACES Filmic exposure calibration (`1.04` Day / `1.14` Night)
 */
export function createDayNightRig(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isDark: boolean,
  enableShadows: boolean,
  skyRadius = 180
): DayNightLightRig {
  const dayTop = new THREE.Color(0x186bb8);
  const nightTop = new THREE.Color(0x04091a);
  const dayMid = new THREE.Color(0x73c4f4);
  const nightMid = new THREE.Color(0x0d1d44);
  const dayHorizon = new THREE.Color(0xfde1a2);
  const nightHorizon = new THREE.Color(0x3a263e); // subtle warm golden-plum London city glow along night horizon!
  const dayGround = new THREE.Color(0x4b7499);
  const nightGround = new THREE.Color(0x060b1c);

  const dayHemiSky = new THREE.Color(0xdcf0ff);
  const nightHemiSky = new THREE.Color(0x2c4884);
  const dayHemiGround = new THREE.Color(0x6c5c46);
  const nightHemiGround = new THREE.Color(0x3a2514); // warm golden bounce from lit river & city!

  const daySunCol = new THREE.Color(0xfff1cf);
  const nightSunCol = new THREE.Color(0xffd78a); // warm champagne-gold key lighting (NOT cold blue!)
  const dayFillCol = new THREE.Color(0xffdca0);
  const nightFillCol = new THREE.Color(0xf59e0b); // radiant golden rim accent!
  const dayFogCol = new THREE.Color(0xc6dff2);
  const nightFogCol = new THREE.Color(0x0c193c);

  const daySunPos = new THREE.Vector3(28, 36, 22);
  const nightSunPos = new THREE.Vector3(18, 28, 24);

  let nightMix = isDark ? 1.0 : 0.0;
  let targetNightMix = nightMix;

  const skyGeo = new THREE.SphereGeometry(skyRadius, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: dayTop.clone().lerp(nightTop, nightMix) },
      uMidColor: { value: dayMid.clone().lerp(nightMid, nightMix) },
      uHorizonColor: { value: dayHorizon.clone().lerp(nightHorizon, nightMix) },
      uGroundColor: { value: dayGround.clone().lerp(nightGround, nightMix) },
      uSunDir: { value: daySunPos.clone().normalize() },
      uSunGlow: { value: isDark ? 0.0 : 0.36 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunDir;
      uniform float uSunGlow;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = dir.y;
        vec3 col;
        if (h >= 0.0) {
          vec3 lowMix = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
          col = mix(lowMix, uTopColor, smoothstep(0.22, 0.85, h));
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));
        }
        // Subtle atmospheric solar bloom in Day Mode (never washes out sky)
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        col += vec3(1.0, 0.90, 0.64) * (pow(sunDot, 16.0) * uSunGlow + pow(sunDot, 140.0) * uSunGlow * 1.6);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  // Subtle controlled Day Mode solar bloom sprite high in upper sky
  const sunHalo = createBloomHaloSprite({
    color: 0xffe4a0,
    scale: 28,
    opacity: isDark ? 0.0 : 0.42,
  });
  sunHalo.position.set(42, 54, -82);
  sunHalo.visible = !isDark;
  scene.add(sunHalo);

  // Twinkling starfield visible in Night Mode
  const starCount = 260;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.random() * Math.PI * 0.44;
    const r = skyRadius * 0.92;
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.cos(phi) + 6;
    starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xfff5cc,
    size: 0.95,
    transparent: true,
    opacity: isDark ? 0.85 : 0.0,
    depthWrite: false,
  });
  const starsPoints = new THREE.Points(starGeo, starMat);
  starsPoints.visible = isDark;
  scene.add(starsPoints);

  const hemi = new THREE.HemisphereLight(
    dayHemiSky.clone().lerp(nightHemiSky, nightMix),
    dayHemiGround.clone().lerp(nightHemiGround, nightMix),
    lerp(1.18, 0.95, nightMix)
  );
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(
    daySunCol.clone().lerp(nightSunCol, nightMix),
    lerp(2.42, 1.82, nightMix)
  );
  sun.position.copy(daySunPos).lerp(nightSunPos, nightMix);
  if (enableShadows && renderer.shadowMap.enabled) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 110;
    sun.shadow.camera.left = -28;
    sun.shadow.camera.right = 28;
    sun.shadow.camera.top = 28;
    sun.shadow.camera.bottom = -28;
    sun.shadow.bias = -0.0005;
  }
  scene.add(sun);

  const fill = new THREE.DirectionalLight(
    dayFillCol.clone().lerp(nightFillCol, nightMix),
    lerp(0.75, 1.38, nightMix)
  );
  fill.position.set(-22, 12, -18);
  scene.add(fill);

  let envTex = buildProceduralEnvMap(renderer, isDark);
  scene.environment = envTex;
  scene.fog = new THREE.FogExp2(
    dayFogCol.clone().lerp(nightFogCol, nightMix).getHex(),
    lerp(0.0052, 0.0072, nightMix)
  );
  renderer.toneMappingExposure = lerp(1.04, 1.14, nightMix);

  const applyMix = (m: number, ren: THREE.WebGLRenderer) => {
    skyMat.uniforms.uTopColor.value.copy(dayTop).lerp(nightTop, m);
    skyMat.uniforms.uMidColor.value.copy(dayMid).lerp(nightMid, m);
    skyMat.uniforms.uHorizonColor.value.copy(dayHorizon).lerp(nightHorizon, m);
    skyMat.uniforms.uGroundColor.value.copy(dayGround).lerp(nightGround, m);
    skyMat.uniforms.uSunGlow.value = lerp(0.36, 0.0, m);

    sunHalo.visible = m < 0.92;
    (sunHalo.material as THREE.SpriteMaterial).opacity = lerp(0.42, 0.0, m);

    starsPoints.visible = m > 0.08;
    starMat.opacity = lerp(0.0, 0.85, m);

    hemi.color.copy(dayHemiSky).lerp(nightHemiSky, m);
    hemi.groundColor.copy(dayHemiGround).lerp(nightHemiGround, m);
    hemi.intensity = lerp(1.18, 0.95, m);

    sun.color.copy(daySunCol).lerp(nightSunCol, m);
    sun.intensity = lerp(2.42, 1.82, m);
    sun.position.copy(daySunPos).lerp(nightSunPos, m);

    fill.color.copy(dayFillCol).lerp(nightFillCol, m);
    fill.intensity = lerp(0.75, 1.38, m);

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(dayFogCol).lerp(nightFogCol, m);
      scene.fog.density = lerp(0.0052, 0.0072, m);
    }

    ren.toneMappingExposure = lerp(1.04, 1.14, m);
  };

  const updateTheme = (dark: boolean, ren: THREE.WebGLRenderer) => {
    targetNightMix = dark ? 1.0 : 0.0;
    const nextEnv = buildProceduralEnvMap(ren, dark);
    envTex.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
    // Kick off immediate step so single-frame renders / tests reflect the new mode right away
    nightMix = lerp(nightMix, targetNightMix, 0.35);
    applyMix(nightMix, ren);
  };

  const tick = (dt: number, ren: THREE.WebGLRenderer): number => {
    if (Math.abs(targetNightMix - nightMix) > 0.002) {
      nightMix += (targetNightMix - nightMix) * Math.min(1, dt * 4.5);
      if (Math.abs(targetNightMix - nightMix) <= 0.002) {
        nightMix = targetNightMix;
      }
      applyMix(nightMix, ren);
    }
    return nightMix;
  };

  const dispose = () => {
    skyGeo.dispose();
    skyMat.dispose();
    starGeo.dispose();
    starMat.dispose();
    (sunHalo.material as THREE.SpriteMaterial).dispose();
    envTex.dispose();
  };

  return {
    hemi,
    sun,
    fill,
    skyMesh,
    starsPoints,
    sunHalo,
    getNightMix: () => nightMix,
    tick,
    updateTheme,
    dispose,
  };
}
