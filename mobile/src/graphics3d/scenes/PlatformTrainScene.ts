import * as THREE from 'three';
import {
  buildProceduralEnvMap,
  cloneGlbInstance,
  disposeObject3D,
  getPlatformConcreteTexture,
  getWalnutWoodTexture,
  loadGlbAsset,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

interface WalkingPassenger {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  speed: number;
  dir: number;
  zMin: number;
  zMax: number;
  isWalker: boolean;
}

/**
 * Phase 6A: Physical 3D Railway Platform & Express Train (Preserves exact 30/70 spatial split).
 * - Left 30%: Blender `train_locomotive.glb` coupled coaches on physical gravel ballast,
 *   instanced sleepers & parallel gleaming steel rails (partly extending past left viewport edge).
 * - Right 70%: Textured concrete/stone station platform, safety yellow tactile line, benches,
 *   station clock, canopy lamp posts, and rigged Blender `passenger.glb` commuters walking & waiting.
 */
export function createPlatformTrainController(accentHex: string): Scene3DController {
  let rootGroup: THREE.Group | null = null;
  let envTex: THREE.Texture | null = null;
  let trainGroup: THREE.Group | null = null;
  let platformMat: THREE.MeshStandardMaterial | null = null;
  let lampGlowMat: THREE.MeshStandardMaterial | null = null;
  let keyLight: THREE.DirectionalLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let clockHand: THREE.Mesh | null = null;

  const passengers: WalkingPassenger[] = [];

  const applyTheme = (isDark: boolean, renderer: THREE.WebGLRenderer, scene: THREE.Scene) => {
    scene.background = new THREE.Color(isDark ? 0x080f20 : 0xd2cabd);
    if (platformMat) {
      platformMat.map = getPlatformConcreteTexture(isDark, 6, 12);
      platformMat.color.setHex(isDark ? 0x64748b : 0xe5dfd4);
      platformMat.needsUpdate = true;
    }
    if (lampGlowMat) {
      lampGlowMat.emissiveIntensity = isDark ? 3.2 : 0.4;
    }
    if (hemiLight) {
      hemiLight.color.setHex(isDark ? 0x3b5998 : 0xe8f4ff);
      hemiLight.groundColor.setHex(isDark ? 0x0b1224 : 0x6b6052);
      hemiLight.intensity = isDark ? 0.9 : 1.3;
    }
    if (keyLight) {
      keyLight.color.setHex(isDark ? 0x9ec5ff : 0xfff6e5);
      keyLight.intensity = isDark ? 1.45 : 2.1;
    }
    const nextEnv = buildProceduralEnvMap(renderer, isDark);
    envTex?.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      scene.background = new THREE.Color(isDark ? 0x080f20 : 0xd2cabd);
      envTex = buildProceduralEnvMap(renderer, isDark);
      scene.environment = envTex;

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // Architectural Top-Down / Subtle Oblique Lighting
      hemiLight = new THREE.HemisphereLight(isDark ? 0x3b5998 : 0xe8f4ff, 0x3d362d, isDark ? 0.9 : 1.3);
      scene.add(hemiLight);

      keyLight = new THREE.DirectionalLight(isDark ? 0x9ec5ff : 0xfff6e5, isDark ? 1.45 : 2.1);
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

      const warmStationLight = new THREE.PointLight(0xfbbf24, isDark ? 26 : 8, 22, 1.5);
      warmStationLight.position.set(2.5, 6.5, 0);
      scene.add(warmStationLight);

      // =====================================================================
      // 1. GRAVEL TRACK BED, INSTANCED SLEEPERS & PARALLEL STEEL RAILS (LEFT 30%)
      // =====================================================================
      const ballastMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x161b26 : 0x555b66, roughness: 0.95 });
      const trackBed = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.4, 38), ballastMat);
      trackBed.position.set(-4.6, -0.2, 0);
      trackBed.receiveShadow = true;
      rootGroup.add(trackBed);

      // Instanced wooden/concrete railway sleepers (46 sleepers in 1 draw call!)
      const sleeperMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x262d3d : 0x4b4238, roughness: 0.88 });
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

      // Gleaming Parallel Steel Rails (Standard gauge ~1.435m)
      const railSteelMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ec, roughness: 0.22, metalness: 0.92 });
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
        color: isDark ? 0x64748b : 0xe5dfd4,
        roughness: 0.78,
      });
      const platformSlab = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.15, 38), platformMat);
      platformSlab.position.set(5.2, 0.42, 0);
      platformSlab.receiveShadow = true;
      rootGroup.add(platformSlab);

      // Tactile Bright Yellow Platform Safety Edge Line
      const yellowMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: isDark ? 0.45 : 0.08,
        roughness: 0.55,
      });
      const safetyLine = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 38), yellowMat);
      safetyLine.position.set(-1.55, 1.01, 0);
      rootGroup.add(safetyLine);

      // Club Accent Guiding Strip embedded along platform edge
      const accentStrip = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.03, 38),
        new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.4, metalness: 0.3 })
      );
      accentStrip.position.set(-1.12, 1.01, 0);
      rootGroup.add(accentStrip);

      // Wooden & Cast-Iron Station Benches along far side of platform
      const woodMat = new THREE.MeshStandardMaterial({ map: getWalnutWoodTexture(1, 1), roughness: 0.55 });
      const ironMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.85 });
      for (const bz of [-8.8, 8.6]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.10, 2.5), woodMat);
        seat.position.set(6.2, 1.52, bz);
        seat.castShadow = true;
        rootGroup.add(seat);
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.55, 2.5), woodMat);
        back.position.set(6.55, 1.82, bz);
        rootGroup.add(back);
        for (const dz of [-0.95, 0.95]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.52, 0.10), ironMat);
          leg.position.set(6.2, 1.24, bz + dz);
          rootGroup.add(leg);
        }
      }

      // Station Lamps & Hanging Platform Clock
      lampGlowMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 3.2 : 0.4,
      });
      for (const lz of [-10.5, 0.0, 10.5]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 4.6, 10), ironMat);
        post.position.set(5.4, 3.3, lz);
        rootGroup.add(post);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.09, 0.09), ironMat);
        arm.position.set(4.8, 5.4, lz);
        rootGroup.add(arm);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), lampGlowMat);
        globe.position.set(4.15, 5.2, lz);
        rootGroup.add(globe);
      }

      // Double-sided architectural Station Clock suspended near center lamp
      const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a034, roughness: 0.25, metalness: 0.88 });
      const clockCasing = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.24, 24), brassMat);
      clockCasing.position.set(4.15, 4.4, -4.6);
      rootGroup.add(clockCasing);
      const clockFace = new THREE.Mesh(
        new THREE.CircleGeometry(0.55, 24),
        new THREE.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfef3c7, emissiveIntensity: 0.5 })
      );
      clockFace.rotation.x = -Math.PI / 2;
      clockFace.position.set(4.15, 4.53, -4.6);
      rootGroup.add(clockFace);
      clockHand = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.42), ironMat);
      clockHand.position.set(4.15, 4.55, -4.6);
      rootGroup.add(clockHand);

      // =====================================================================
      // 3. BLENDER EXPRESS TRAIN (`train_locomotive.glb`) — 2 COUPLED COACHES
      // =====================================================================
      const [trainAsset, passengerAsset] = await Promise.all([
        loadGlbAsset('train_locomotive'),
        loadGlbAsset('passenger'),
      ]);

      trainGroup = new THREE.Group();
      // Place on the left rails (x = -4.5) so left ~30% of the top-down frame shows the gleaming express train!
      const { root: coach1 } = cloneGlbInstance(trainAsset, { castShadow: true, receiveShadow: true });
      coach1.position.set(-4.5, 0.24, 5.2);
      trainGroup.add(coach1);

      const { root: coach2 } = cloneGlbInstance(trainAsset, { castShadow: true, receiveShadow: true });
      coach2.position.set(-4.5, 0.24, -6.2);
      coach2.rotation.y = Math.PI; // back-to-back express consist!
      trainGroup.add(coach2);
      rootGroup.add(trainGroup);

      // =====================================================================
      // 4. RIGGED BLENDER COMMUTER PASSENGERS (`passenger.glb`) ON PLATFORM
      // =====================================================================
      passengers.length = 0;
      const pSpecs = [
        { x: -0.35, z: -9.0, walker: true, dir: 1, speed: 1.15 },
        { x: 5.0, z: 7.4, walker: true, dir: -1, speed: 0.95 },
        { x: -0.55, z: 2.2, walker: false, dir: 1, speed: 0 },
      ];
      for (const ps of pSpecs) {
        const inst = cloneGlbInstance(passengerAsset, { castShadow: true });
        inst.root.position.set(ps.x, 1.0, ps.z);
        inst.root.rotation.y = ps.walker ? (ps.dir > 0 ? 0 : Math.PI) : -Math.PI / 2;
        inst.root.scale.setScalar(1.05);
        rootGroup.add(inst.root);

        const clip = ps.walker ? inst.actions.Walk : inst.actions.WaitIdle;
        if (clip) {
          clip.setLoop(THREE.LoopRepeat, Infinity).play();
        }
        passengers.push({
          root: inst.root,
          mixer: inst.mixer,
          speed: ps.speed,
          dir: ps.dir,
          zMin: -12.5,
          zMax: 12.5,
          isWalker: ps.walker,
        });
      }

      // Elevated Top-Down Architectural Perspective Camera preserving strict 30% train / 70% platform!
      camera.fov = 40;
      camera.updateProjectionMatrix();
      camera.position.set(1.6, 22.5, 3.8);
      camera.lookAt(0.8, 1.0, -0.4);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      // Subtle idle express-train hum & arrival settle
      if (trainGroup) {
        const settle = Math.max(0, 1 - elapsed * 0.75);
        trainGroup.position.z = -settle * settle * 4.5 + Math.sin(elapsed * 2.4) * 0.015;
      }
      if (clockHand) {
        clockHand.rotation.y = -elapsed * 0.18;
      }

      // Update animated rigged passengers walking & waiting on platform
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
        }
      }

      // Subtle living architectural camera breath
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
    },
  };
}
