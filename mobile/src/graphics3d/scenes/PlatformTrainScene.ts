import * as THREE from 'three';
import {
  applyFresnelRimEnhancement,
  buildProceduralEnvMap,
  cloneGlbInstance,
  createBloomHaloSprite,
  createContactShadowMesh,
  disposeObject3D,
  enhanceGlbCharacterMaterial,
  ensureUv2,
  getBakedCornerAoTexture,
  getBrushedMetalNormalTexture,
  getBrushedMetalRoughnessTexture,
  getConcreteNormalTexture,
  getConcreteRoughnessTexture,
  getPlatformConcreteTexture,
  getWalnutWoodTexture,
  getWoodNormalTexture,
  loadGlbAsset,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

interface CommuterEntry {
  root: THREE.Object3D;
  shadow: THREE.Mesh;
  mixer: THREE.AnimationMixer;
  speed: number;
  dir: number;
  zMin: number;
  zMax: number;
  isWalker: boolean;
}

/**
 * Phase 6A+: Physical 3D Railway Platform & Express Train (Preserves exact 30/70 top-down layout).
 * - Full PBR Normal + Roughness + Baked Corner AO on concrete platform, rails, sleepers, benches & brass clock.
 * - Blender `train_locomotive.glb` with metallic Fresnel sheen + grounded contact shadows.
 * - Rigged animated `passenger.glb` commuters with Subsurface Scattering (SSS) skin & tracking contact shadows.
 * - Selective golden bloom halos around platform globe lamps & warm golden architectural night atmosphere.
 */
export function createPlatformTrainController(accentHex: string): Scene3DController {
  let rootGroup: THREE.Group | null = null;
  let envTex: THREE.Texture | null = null;
  let trainGroup: THREE.Group | null = null;
  let clockHand: THREE.Mesh | null = null;
  let keyLight: THREE.DirectionalLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let platformMat: THREE.MeshStandardMaterial | null = null;
  let lampGlowMat: THREE.MeshStandardMaterial | null = null;
  const lampHalos: THREE.Sprite[] = [];
  const passengers: CommuterEntry[] = [];

  const applyTheme = (isDark: boolean, renderer: THREE.WebGLRenderer, scene: THREE.Scene) => {
    scene.background = new THREE.Color(isDark ? 0x070e1f : 0xd5cdbf);
    renderer.toneMappingExposure = isDark ? 1.14 : 1.05;
    if (hemiLight) {
      hemiLight.color.setHex(isDark ? 0x3b5998 : 0xe8f4ff);
      hemiLight.groundColor.setHex(isDark ? 0x261a10 : 0x4b4032);
      hemiLight.intensity = isDark ? 0.95 : 1.3;
    }
    if (keyLight) {
      keyLight.color.setHex(isDark ? 0xffd584 : 0xfff5e0);
      keyLight.intensity = isDark ? 1.65 : 2.15;
    }
    if (platformMat) {
      platformMat.map = getPlatformConcreteTexture(isDark, 6, 12);
      platformMat.color.setHex(isDark ? 0x64748b : 0xe5dfd4);
      platformMat.needsUpdate = true;
    }
    if (lampGlowMat) {
      lampGlowMat.emissiveIntensity = isDark ? 3.4 : 0.45;
    }
    for (const h of lampHalos) {
      h.visible = isDark;
      (h.material as THREE.SpriteMaterial).opacity = isDark ? 0.64 : 0.0;
    }
    const nextEnv = buildProceduralEnvMap(renderer, isDark);
    envTex?.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      scene.background = new THREE.Color(isDark ? 0x070e1f : 0xd5cdbf);
      renderer.toneMappingExposure = isDark ? 1.14 : 1.05;
      envTex = buildProceduralEnvMap(renderer, isDark);
      scene.environment = envTex;

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // Architectural Top-Down Warm Golden / Daylight Lighting
      hemiLight = new THREE.HemisphereLight(
        isDark ? 0x3b5998 : 0xe8f4ff,
        isDark ? 0x261a10 : 0x4b4032,
        isDark ? 0.95 : 1.3
      );
      scene.add(hemiLight);

      keyLight = new THREE.DirectionalLight(isDark ? 0xffd584 : 0xfff5e0, isDark ? 1.65 : 2.15);
      keyLight.position.set(10, 24, 6);
      if (quality !== 'low' && renderer.shadowMap.enabled) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.left = -14;
        keyLight.shadow.camera.right = 14;
        keyLight.shadow.camera.top = 18;
        keyLight.shadow.camera.bottom = -18;
      }
      scene.add(keyLight);

      const warmStationLight = new THREE.PointLight(0xffbe42, isDark ? 34 : 10, 26, 1.4);
      warmStationLight.position.set(2.5, 6.5, 0);
      scene.add(warmStationLight);

      const metalNormal = getBrushedMetalNormalTexture(3, 6);
      const metalRough = getBrushedMetalRoughnessTexture(3, 6);
      const concreteNormal = getConcreteNormalTexture(6, 12);
      const concreteRough = getConcreteRoughnessTexture(6, 12);
      const woodNormal = getWoodNormalTexture(1, 1);
      const cornerAo = getBakedCornerAoTexture();

      // =====================================================================
      // 1. GRAVEL TRACK BED, INSTANCED SLEEPERS & PARALLEL STEEL RAILS (LEFT 30%)
      // =====================================================================
      const ballastMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x161b26 : 0x555b66,
        normalMap: concreteNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughness: 0.94,
      });
      const trackBed = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(6.5, 0.4, 38)), ballastMat);
      trackBed.position.set(-4.6, -0.2, 0);
      trackBed.receiveShadow = true;
      rootGroup.add(trackBed);

      const sleeperMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x262d3d : 0x4b4238,
        normalMap: woodNormal,
        normalScale: new THREE.Vector2(0.5, 0.5),
        roughness: 0.88,
      });
      const sleeperCount = 46;
      const sleeperInst = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 0.16, 0.28), sleeperMat, sleeperCount);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < sleeperCount; i++) {
        dummy.position.set(-4.5, 0.04, -18 + i * 0.8);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        sleeperInst.setMatrixAt(i, dummy.matrix);
      }
      rootGroup.add(sleeperInst);

      const railSteelMat = new THREE.MeshStandardMaterial({
        color: 0xe6decb,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.4, 0.4),
        roughnessMap: metalRough,
        roughness: 0.22,
        metalness: 0.94,
        envMapIntensity: 1.55,
      });
      for (const rx of [-5.22, -3.78]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 38), railSteelMat);
        rail.position.set(rx, 0.18, 0);
        rootGroup.add(rail);
      }

      // =====================================================================
      // 2. STATION PLATFORM CONCRETE FLOOR, SAFETY LINE, BENCHES, CLOCK & LAMPS (RIGHT 70%)
      // =====================================================================
      platformMat = new THREE.MeshStandardMaterial({
        map: getPlatformConcreteTexture(isDark, 6, 12),
        normalMap: concreteNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: concreteRough,
        roughness: 0.84,
        aoMap: cornerAo,
        aoMapIntensity: 0.52,
        color: isDark ? 0x64748b : 0xe5dfd4,
      });
      const platformSlab = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(14.5, 1.15, 38)), platformMat);
      platformSlab.position.set(5.2, 0.42, 0);
      platformSlab.receiveShadow = true;
      rootGroup.add(platformSlab);

      const yellowMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: isDark ? 0.52 : 0.08,
        roughness: 0.55,
      });
      const safetyLine = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 38), yellowMat);
      safetyLine.position.set(-1.55, 1.01, 0);
      rootGroup.add(safetyLine);

      const accentStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.03, 38),
        new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.36, metalness: 0.35 })
      );
      accentStrip.position.set(-1.12, 1.01, 0);
      rootGroup.add(accentStrip);

      // Wooden & Cast-Iron Station Benches + Soft Grounded Contact Shadows
      const woodMat = new THREE.MeshStandardMaterial({
        map: getWalnutWoodTexture(1, 1),
        normalMap: woodNormal,
        normalScale: new THREE.Vector2(0.6, 0.6),
        aoMap: cornerAo,
        aoMapIntensity: 0.4,
        roughness: 0.52,
      });
      const ironMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.86 });
      for (const bz of [-8.8, 8.6]) {
        const seat = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.75, 0.1, 2.5)), woodMat);
        seat.position.set(6.2, 1.52, bz);
        seat.castShadow = true;
        rootGroup.add(seat);
        const back = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.1, 0.55, 2.5)), woodMat);
        back.position.set(6.55, 1.82, bz);
        rootGroup.add(back);
        for (const dz of [-0.95, 0.95]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.52, 0.1), ironMat);
          leg.position.set(6.2, 1.24, bz + dz);
          rootGroup.add(leg);
        }
        const bShadow = createContactShadowMesh(1.45, 3.1, 0.52);
        bShadow.position.set(6.2, 1.015, bz);
        rootGroup.add(bShadow);
      }

      // Station Lamps + Golden Bloom Halos & Hanging Brass Platform Clock
      lampGlowMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 3.4 : 0.45,
      });
      lampHalos.length = 0;
      for (const lz of [-10.5, 0.0, 10.5]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 4.6, 10), ironMat);
        post.position.set(5.4, 3.3, lz);
        rootGroup.add(post);
        const postShadow = createContactShadowMesh(0.95, 0.95, 0.48);
        postShadow.position.set(5.4, 1.015, lz);
        rootGroup.add(postShadow);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.09, 0.09), ironMat);
        arm.position.set(4.8, 5.4, lz);
        rootGroup.add(arm);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), lampGlowMat);
        globe.position.set(4.15, 5.2, lz);
        rootGroup.add(globe);

        const halo = createBloomHaloSprite({ color: 0xffc84d, scale: 3.2, opacity: isDark ? 0.64 : 0.0 });
        halo.position.set(4.15, 5.2, lz);
        halo.visible = isDark;
        rootGroup.add(halo);
        lampHalos.push(halo);
      }

      const brassMat = new THREE.MeshStandardMaterial({
        color: 0xe2ad42,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughness: 0.24,
        metalness: 0.92,
        envMapIntensity: 1.55,
      });
      const clockCasing = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.24, 24), brassMat);
      clockCasing.position.set(4.15, 4.4, -4.6);
      rootGroup.add(clockCasing);
      const clockFace = new THREE.Mesh(
        new THREE.CircleGeometry(0.55, 24),
        new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfde68a, emissiveIntensity: 0.65 })
      );
      clockFace.rotation.x = -Math.PI / 2;
      clockFace.position.set(4.15, 4.53, -4.6);
      rootGroup.add(clockFace);
      clockHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.42), ironMat);
      clockHand.position.set(4.15, 4.55, -4.6);
      rootGroup.add(clockHand);

      // =====================================================================
      // 3. BLENDER EXPRESS TRAIN (`train_locomotive.glb`) — 2 COUPLED COACHES + PBR SHEEN
      // =====================================================================
      const [trainAsset, passengerAsset] = await Promise.all([
        loadGlbAsset('train_locomotive'),
        loadGlbAsset('passenger'),
      ]);

      const enhanceTrainMat = (mat: THREE.MeshStandardMaterial, meshName: string) => {
        const key = `${(mat.name || '').toLowerCase()} ${meshName.toLowerCase()}`;
        if (/glass|window/.test(key)) {
          mat.roughness = 0.08;
          mat.metalness = 0.25;
          mat.envMapIntensity = 1.65;
          applyFresnelRimEnhancement(mat, {
            color: 0xffd782,
            intensity: 0.55,
            power: 2.5,
            cacheKey: 'cl_fresnel_train_glass',
          });
        } else if (mat.metalness > 0.3 || /body|hull|roof|stripe|gold/.test(key)) {
          mat.normalMap = metalNormal;
          mat.normalScale = new THREE.Vector2(0.35, 0.35);
          mat.envMapIntensity = 1.5;
          applyFresnelRimEnhancement(mat, {
            color: 0xffe0a0,
            intensity: 0.38,
            power: 2.8,
            cacheKey: 'cl_fresnel_train_hull',
          });
        }
      };

      trainGroup = new THREE.Group();
      const { root: coach1 } = cloneGlbInstance(trainAsset, {
        castShadow: renderer.shadowMap.enabled,
        receiveShadow: true,
        cloneMaterials: true,
        onMaterial: enhanceTrainMat,
      });
      coach1.position.set(-4.5, 0.24, 5.2);
      trainGroup.add(coach1);

      const { root: coach2 } = cloneGlbInstance(trainAsset, {
        castShadow: renderer.shadowMap.enabled,
        receiveShadow: true,
        cloneMaterials: true,
        onMaterial: enhanceTrainMat,
      });
      coach2.position.set(-4.5, 0.24, -6.2);
      coach2.rotation.y = Math.PI;
      trainGroup.add(coach2);

      // Grounded track bed shadow beneath the coupled express coaches
      const trainShadow = createContactShadowMesh(3.6, 22.0, 0.62);
      trainShadow.position.set(-4.5, 0.14, -0.5);
      trainGroup.add(trainShadow);
      rootGroup.add(trainGroup);

      // =====================================================================
      // 4. RIGGED BLENDER COMMUTER PASSENGERS (`passenger.glb`) + SKIN SSS + TRACKING SHADOWS
      // =====================================================================
      passengers.length = 0;
      const pSpecs = [
        { x: -0.35, z: -9.0, walker: true, dir: 1, speed: 1.15 },
        { x: 5.0, z: 7.4, walker: true, dir: -1, speed: 0.95 },
        { x: -0.55, z: 2.2, walker: false, dir: 1, speed: 0 },
      ];
      for (const ps of pSpecs) {
        const inst = cloneGlbInstance(passengerAsset, {
          castShadow: renderer.shadowMap.enabled,
          cloneMaterials: true,
          onMaterial: (mat, meshName) => enhanceGlbCharacterMaterial(mat, meshName, { isDark }),
        });
        inst.root.position.set(ps.x, 1.0, ps.z);
        inst.root.rotation.y = ps.walker ? (ps.dir > 0 ? 0 : Math.PI) : -Math.PI / 2;
        inst.root.scale.setScalar(1.05);
        rootGroup.add(inst.root);

        const pShadow = createContactShadowMesh(0.95, 0.95, 0.50);
        pShadow.position.set(ps.x, 1.018, ps.z);
        rootGroup.add(pShadow);

        const clip = ps.walker ? inst.actions.Walk : inst.actions.WaitIdle;
        if (clip) {
          clip.setLoop(THREE.LoopRepeat, Infinity).play();
        }
        passengers.push({
          root: inst.root,
          shadow: pShadow,
          mixer: inst.mixer,
          speed: ps.speed,
          dir: ps.dir,
          zMin: -12.5,
          zMax: 12.5,
          isWalker: ps.walker,
        });
      }

      camera.fov = 40;
      camera.updateProjectionMatrix();
      camera.position.set(1.6, 22.5, 3.8);
      camera.lookAt(0.8, 1.0, -0.4);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      if (trainGroup) {
        const settle = Math.max(0, 1 - elapsed * 0.75);
        trainGroup.position.z = -settle * settle * 4.5 + Math.sin(elapsed * 2.4) * 0.015;
      }
      if (clockHand) {
        clockHand.rotation.y = -elapsed * 0.18;
      }

      for (const p of passengers) {
        p.mixer.update(dt);
        if (p.isWalker) {
          p.root.position.z += p.dir * p.speed * dt;
          if (p.root.position.z > p.zMax) {
            p.dir = -1;
            p.root.rotation.y = Math.PI;
          } else if (p.root.position.z < p.zMin) {
            p.dir = 1;
            p.root.rotation.y = 0;
          }
          p.shadow.position.z = p.root.position.z;
        }
      }

      const isNarrow = ctx.width / Math.max(ctx.height, 1) < 0.85;
      ctx.camera.position.set(
        (isNarrow ? 0.5 : 1.4) + Math.sin(elapsed * 0.35) * 0.18,
        isNarrow ? 25.0 : 21.8,
        3.6 + Math.cos(elapsed * 0.3) * 0.22
      );
      ctx.camera.lookAt(isNarrow ? 0.1 : 0.7, 1.0, -0.3);
    },

    onThemeChange(isDark: boolean, ctx: Scene3DContext) {
      applyTheme(isDark, ctx.renderer, ctx.scene);
    },

    dispose() {
      envTex?.dispose();
      if (rootGroup) disposeObject3D(rootGroup);
      for (const p of passengers) p.mixer.stopAllAction();
      passengers.length = 0;
      lampHalos.length = 0;
    },
  };
}
