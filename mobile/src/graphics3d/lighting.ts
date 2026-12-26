import * as THREE from 'three';

export interface DayNightLightRig {
  hemi: THREE.HemisphereLight;
  sun: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  skyMesh: THREE.Mesh;
  starsPoints: THREE.Points;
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
 * Evaluates an analytic London-inspired sky + sun/moon + warm horizon + river bounce radiance
 * for a unit reflection direction and roughness blur factor (0 = mirror sharp, 1 = diffuse).
 */
function sampleSkyRadiance(
  dx: number,
  dy: number,
  dz: number,
  blur: number,
  isDark: boolean
): [number, number, number] {
  // Normalized sun/moon highlight direction
  const sx = isDark ? -0.48 : 0.56;
  const sy = isDark ? 0.62 : 0.64;
  const sz = isDark ? -0.62 : -0.52;
  const sunDot = Math.max(0, dx * sx + dy * sy + dz * sz);

  // Soften elevation contrast as roughness/blur increases
  const effY = lerp(dy, dy * 0.45 + 0.12, blur * 0.72);

  let r: number;
  let g: number;
  let b: number;

  if (isDark) {
    // Deep sapphire night zenith -> warm London horizon glow -> dark Thames bounce
    if (effY >= 0) {
      const midT = smoothstep(0.0, 0.34, effY);
      const topT = smoothstep(0.24, 0.85, effY);
      // Horizon warm amber-indigo -> mid navy -> deep twilight blue
      r = lerp(lerp(0.36, 0.08, midT), 0.03, topT);
      g = lerp(lerp(0.26, 0.15, midT), 0.07, topT);
      b = lerp(lerp(0.24, 0.34, midT), 0.19, topT);
    } else {
      const groundT = smoothstep(0.0, -0.45, effY);
      r = lerp(0.32, 0.04, groundT);
      g = lerp(0.23, 0.07, groundT);
      b = lerp(0.20, 0.14, groundT);
    }

    // Cool moonlight + warm riverside city rim specular lobe
    const moonPower = lerp(42, 3.5, blur);
    const moonSpec = Math.pow(sunDot, moonPower) * lerp(0.85, 0.28, blur);
    const cityBand = Math.exp(-Math.pow((dy + 0.04) / lerp(0.14, 0.42, blur), 2)) * lerp(0.45, 0.22, blur);
    r += moonSpec * 0.82 + cityBand * 0.88;
    g += moonSpec * 0.90 + cityBand * 0.54;
    b += moonSpec * 1.0 + cityBand * 0.18;
  } else {
    // Bright crisp daylight sky -> golden sunlit horizon -> reflective Thames blue bounce
    if (effY >= 0) {
      const midT = smoothstep(0.0, 0.30, effY);
      const topT = smoothstep(0.22, 0.88, effY);
      r = lerp(lerp(0.98, 0.46, midT), 0.16, topT);
      g = lerp(lerp(0.89, 0.76, midT), 0.47, topT);
      b = lerp(lerp(0.70, 0.96, midT), 0.82, topT);
    } else {
      const groundT = smoothstep(0.0, -0.5, effY);
      r = lerp(0.84, 0.20, groundT);
      g = lerp(0.80, 0.35, groundT);
      b = lerp(0.70, 0.54, groundT);
    }

    // Crisp sun specular highlight lobe (widens smoothly with roughness)
    const sunPower = lerp(64, 3.0, blur);
    const sunSpec = Math.pow(sunDot, sunPower) * lerp(1.0, 0.32, blur);
    r += sunSpec * 1.0;
    g += sunSpec * 0.96;
    b += sunSpec * 0.84;
  }

  return [clamp01(r), clamp01(g), clamp01(b)];
}

/**
 * Generates raw RGBA8 pixels formatted in Three.js's exact `CubeUVReflectionMapping` atlas layout
 * (maxMip = 4 -> 336x64: 7 roughness filter columns x 6 16x16 faces with 1px clamped border).
 *
 * CRITICAL FOR iOS / ANDROID `expo-gl`:
 * - Uses `THREE.UnsignedByteType` (`GL_RGBA8`) instead of `THREE.HalfFloatType` (`GL_RGBA16F`).
 * - Requires ZERO `EXT_color_buffer_float`, ZERO `PMREMGenerator`, and ZERO offscreen FBOs.
 * - Because `mapping === THREE.CubeUVReflectionMapping`, Three.js `WebGLCubeUVMaps` uses this
 *   texture directly in PBR shaders without ever invoking `PMREMGenerator`.
 */
function buildCubeUvPixelBuffer(isDark: boolean): Uint8Array {
  if (isDark && cachedNightCubeUvBytes) return cachedNightCubeUvBytes;
  if (!isDark && cachedDayCubeUvBytes) return cachedDayCubeUvBytes;

  const FACE_SIZE = 16; // maxMip = 4 -> exp2(4) = 16
  const WIDTH = 3 * 7 * FACE_SIZE; // 336
  const HEIGHT = 4 * FACE_SIZE; // 64
  const data = new Uint8Array(WIDTH * HEIGHT * 4);

  // Pre-fill full buffer with soft ambient so lower unused rows (y = 32..63) never bleed black
  const [ambR, ambG, ambB] = sampleSkyRadiance(0, 0.25, 0, 1.0, isDark);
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

  // Fill all 7 roughness columns (filterInt = 0..6, sharpest mirror -> broadest diffuse)
  for (let filterInt = 0; filterInt < 7; filterInt++) {
    const blur = filterInt / 6;
    const colBaseX = filterInt * 3 * FACE_SIZE;

    for (let face = 0; face < 6; face++) {
      const faceCol = face % 3;
      const faceRow = face > 2 ? 1 : 0;
      const x0 = colBaseX + faceCol * FACE_SIZE;
      const y0 = faceRow * FACE_SIZE;

      for (let ly = 0; ly < FACE_SIZE; ly++) {
        // Match Three.js cube_uv_reflection_fragment: uv = getUV * (faceSize - 2) + 1
        const v = Math.max(-1, Math.min(1, ((ly - 1) / (FACE_SIZE - 2)) * 2 - 1));
        for (let lx = 0; lx < FACE_SIZE; lx++) {
          const u = Math.max(-1, Math.min(1, ((lx - 1) / (FACE_SIZE - 2)) * 2 - 1));

          // Inverse of Three.js getUV(direction, face)
          let dx = 0;
          let dy = 0;
          let dz = 0;
          switch (face) {
            case 0: // +X
              dx = 1;
              dy = v;
              dz = u;
              break;
            case 1: // +Y
              dx = -u;
              dy = 1;
              dz = -v;
              break;
            case 2: // +Z
              dx = -u;
              dy = v;
              dz = 1;
              break;
            case 3: // -X
              dx = -1;
              dy = v;
              dz = -u;
              break;
            case 4: // -Y
              dx = -u;
              dy = -1;
              dz = v;
              break;
            default: // 5: -Z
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
 * Works identically on iOS 27 `expo-gl`, Android `expo-gl`, Desktop Web, and Mobile Web
 * with ZERO `EXT_color_buffer_float` / `HalfFloatType` / `PMREMGenerator` dependencies.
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
 * Installs a cinematic Day/Night atmospheric sky dome, directional sun/moon lighting with shadows,
 * hemisphere sky/ground bounce, warm rim fill, twinkling night starfield, and exponential depth fog.
 */
export function createDayNightRig(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  isDark: boolean,
  enableShadows: boolean,
  skyRadius = 180
): DayNightLightRig {
  // Smooth vertical gradient sky shader dome
  const skyGeo = new THREE.SphereGeometry(skyRadius, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(isDark ? 0x040817 : 0x1d78c2) },
      uMidColor: { value: new THREE.Color(isDark ? 0x0f1d42 : 0x76c7f4) },
      uHorizonColor: { value: new THREE.Color(isDark ? 0x24335e : 0xfce1a6) },
      uGroundColor: { value: new THREE.Color(isDark ? 0x050914 : 0x4b7499) },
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
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col;
        if (h >= 0.0) {
          vec3 lowMix = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
          col = mix(lowMix, uTopColor, smoothstep(0.22, 0.85, h));
        } else {
          col = mix(uHorizonColor, uGroundColor, smoothstep(0.0, -0.35, h));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  scene.add(skyMesh);

  // Subtle starfield visible in Night mode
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
    color: 0xfef9c3,
    size: 0.95,
    transparent: true,
    opacity: isDark ? 0.85 : 0.0,
    depthWrite: false,
  });
  const starsPoints = new THREE.Points(starGeo, starMat);
  starsPoints.visible = isDark;
  scene.add(starsPoints);

  const hemi = new THREE.HemisphereLight(
    isDark ? 0x3b5998 : 0xdbf0ff,
    isDark ? 0x0b1224 : 0x5c5244,
    isDark ? 0.95 : 1.2
  );
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(isDark ? 0x9ec5ff : 0xfff5dc, isDark ? 1.4 : 2.35);
  sun.position.set(28, 36, 22);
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

  // Warm rim / bounce fill light (golden sunset bounce by day, warm London city glow by night)
  const fill = new THREE.DirectionalLight(isDark ? 0xf59e0b : 0xffdf9e, isDark ? 1.0 : 0.7);
  fill.position.set(-22, 10, -18);
  scene.add(fill);

  let envTex = buildProceduralEnvMap(renderer, isDark);
  scene.environment = envTex;
  scene.fog = new THREE.FogExp2(isDark ? 0x0b1530 : 0xc6dff2, isDark ? 0.0075 : 0.0055);

  const updateTheme = (dark: boolean, ren: THREE.WebGLRenderer) => {
    skyMat.uniforms.uTopColor.value.setHex(dark ? 0x040817 : 0x1d78c2);
    skyMat.uniforms.uMidColor.value.setHex(dark ? 0x0f1d42 : 0x76c7f4);
    skyMat.uniforms.uHorizonColor.value.setHex(dark ? 0x24335e : 0xfce1a6);
    skyMat.uniforms.uGroundColor.value.setHex(dark ? 0x050914 : 0x4b7499);
    starsPoints.visible = dark;
    starMat.opacity = dark ? 0.85 : 0.0;

    hemi.color.setHex(dark ? 0x3b5998 : 0xdbf0ff);
    hemi.groundColor.setHex(dark ? 0x0b1224 : 0x5c5244);
    hemi.intensity = dark ? 0.95 : 1.2;

    sun.color.setHex(dark ? 0x9ec5ff : 0xfff5dc);
    sun.intensity = dark ? 1.4 : 2.35;
    sun.position.set(dark ? -24 : 28, dark ? 32 : 36, dark ? -18 : 22);

    fill.color.setHex(dark ? 0xf59e0b : 0xffdf9e);
    fill.intensity = dark ? 1.05 : 0.7;

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.setHex(dark ? 0x0b1530 : 0xc6dff2);
      scene.fog.density = dark ? 0.0075 : 0.0055;
    }

    const nextEnv = buildProceduralEnvMap(ren, dark);
    envTex.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
  };

  const dispose = () => {
    skyGeo.dispose();
    skyMat.dispose();
    starGeo.dispose();
    starMat.dispose();
    envTex.dispose();
  };

  return { hemi, sun, fill, skyMesh, starsPoints, updateTheme, dispose };
}
