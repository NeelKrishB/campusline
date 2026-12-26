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

/**
 * Generates an offline procedural IBL Environment Map via PMREMGenerator so metallic brass,
 * London Eye glass pods, stainless rails, and river water have crisp PBR specular reflections
 * on iOS, Android, and Web without downloading external HDRI files.
 */
export function buildProceduralEnvMap(renderer: THREE.WebGLRenderer, isDark: boolean): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(20, 20, 12);
  const skyMat = new THREE.MeshBasicMaterial({
    color: isDark ? 0x0b1736 : 0x7dd3fc,
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Warm sun / glowing moon specular highlight lobe
  const discGeo = new THREE.SphereGeometry(2.6, 12, 8);
  const discMat = new THREE.MeshBasicMaterial({
    color: isDark ? 0xfef3c7 : 0xfff8dc,
  });
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.position.set(10, 9, -8);
  envScene.add(disc);

  // Horizon city glow / warm river bounce strip
  const bandGeo = new THREE.CylinderGeometry(18, 18, 5, 24, 1, true);
  const bandMat = new THREE.MeshBasicMaterial({
    color: isDark ? 0xd97706 : 0xfde68a,
    side: THREE.BackSide,
    transparent: true,
    opacity: isDark ? 0.55 : 0.48,
  });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = -1.5;
  envScene.add(band);

  // Ground dark bounce
  const groundGeo = new THREE.PlaneGeometry(40, 40);
  const groundMat = new THREE.MeshBasicMaterial({
    color: isDark ? 0x060b18 : 0x3b6998,
    side: THREE.DoubleSide,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = Math.PI / 2;
  ground.position.y = -6;
  envScene.add(ground);

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  discGeo.dispose();
  discMat.dispose();
  bandGeo.dispose();
  bandMat.dispose();
  groundGeo.dispose();
  groundMat.dispose();
  return rt.texture;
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
    isDark ? 0.9 : 1.15
  );
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(isDark ? 0x9ec5ff : 0xfff5dc, isDark ? 1.35 : 2.35);
  sun.position.set(28, 36, 22);
  if (enableShadows) {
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
  const fill = new THREE.DirectionalLight(isDark ? 0xf59e0b : 0xffdf9e, isDark ? 0.95 : 0.65);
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
    hemi.intensity = dark ? 0.95 : 1.15;

    sun.color.setHex(dark ? 0x9ec5ff : 0xfff5dc);
    sun.intensity = dark ? 1.35 : 2.35;
    sun.position.set(dark ? -24 : 28, dark ? 32 : 36, dark ? -18 : 22);

    fill.color.setHex(dark ? 0xf59e0b : 0xffdf9e);
    fill.intensity = dark ? 1.05 : 0.65;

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
