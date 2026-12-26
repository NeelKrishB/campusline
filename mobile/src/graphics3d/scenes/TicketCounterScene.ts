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
  getGlassRoughnessTexture,
  getMarbleTexture,
  getTicketPaperTexture,
  getWalnutWoodTexture,
  getWoodNormalTexture,
  loadGlbAsset,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

export interface TicketCounterSharedState {
  tearing: boolean;
  tearSeqId: number;
  accentHex: string;
}

/**
 * Phase 5+: 3D Grand Station Railway Ticket Office & Rigged Human Attendant.
 * - Blender-authored `attendant.glb` with warm Subsurface Scattering (SSS) on face, ears & hands,
 *   tailored matte uniform, gleaming brass buttons, and skeletal Idle + ReachTearHandOver clips.
 * - Full PBR Normal + Roughness + Baked Corner AO on walnut paneling, veined marble counter,
 *   brass security grilles, Fresnel glass partitions, soft grounded contact shadows, and selective
 *   warm golden/emerald bloom halos.
 */
export function createTicketCounterController(
  sharedRef: { current: TicketCounterSharedState }
): Scene3DController {
  let rootGroup: THREE.Group | null = null;
  let envTex: THREE.Texture | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let actions: Record<string, THREE.AnimationAction> = {};
  let clockHourHand: THREE.Mesh | null = null;
  let clockMinHand: THREE.Mesh | null = null;
  let ticketMeshMat: THREE.MeshStandardMaterial | null = null;
  let keyLight: THREE.DirectionalLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let lampLight: THREE.PointLight | null = null;
  let wallMat: THREE.MeshStandardMaterial | null = null;
  let marbleMat: THREE.MeshStandardMaterial | null = null;
  let lampHalo: THREE.Sprite | null = null;

  let lastTearSeqId = -1;
  let tearBlend = 0;
  const camPos = new THREE.Vector3(0, 1.56, 2.75);
  const camLook = new THREE.Vector3(0, 1.42, -0.15);

  const playClip = (name: string, fade = 0.16, loop = true) => {
    const next = actions[name];
    if (!next) return;
    Object.values(actions).forEach((a) => {
      if (a !== next) a.fadeOut(fade);
    });
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    next.clampWhenFinished = !loop;
    next.fadeIn(fade).play();
  };

  const applyTheme = (isDark: boolean, renderer: THREE.WebGLRenderer, scene: THREE.Scene) => {
    scene.background = new THREE.Color(isDark ? 0x091124 : 0x2b2017);
    renderer.toneMappingExposure = isDark ? 1.14 : 1.05;
    if (hemiLight) {
      hemiLight.color.setHex(isDark ? 0x4b6390 : 0xfff4e0);
      hemiLight.groundColor.setHex(isDark ? 0x2a1b10 : 0x4a3420);
      hemiLight.intensity = isDark ? 0.95 : 1.32;
    }
    if (keyLight) {
      keyLight.color.setHex(isDark ? 0xffd584 : 0xfff6e3);
      keyLight.intensity = isDark ? 1.85 : 2.25;
    }
    if (lampLight) {
      lampLight.intensity = isDark ? 11.5 : 6.0;
    }
    if (lampHalo) {
      (lampHalo.material as THREE.SpriteMaterial).opacity = isDark ? 0.62 : 0.28;
    }
    if (wallMat) {
      wallMat.color.setHex(isDark ? 0x131e36 : 0xe0d1b8);
    }
    if (marbleMat) {
      marbleMat.map = getMarbleTexture(isDark, 2, 1);
      marbleMat.needsUpdate = true;
    }
    const nextEnv = buildProceduralEnvMap(renderer, isDark);
    envTex?.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      scene.background = new THREE.Color(isDark ? 0x091124 : 0x2b2017);
      renderer.toneMappingExposure = isDark ? 1.14 : 1.05;
      envTex = buildProceduralEnvMap(renderer, isDark);
      scene.environment = envTex;

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // Warm Grand Station Architectural Key + Banker's Lamp + Cool/Golden Rim Fill
      hemiLight = new THREE.HemisphereLight(
        isDark ? 0x4b6390 : 0xfff4e0,
        isDark ? 0x2a1b10 : 0x4a3420,
        isDark ? 0.95 : 1.32
      );
      scene.add(hemiLight);

      keyLight = new THREE.DirectionalLight(isDark ? 0xffd584 : 0xfff6e3, isDark ? 1.85 : 2.25);
      keyLight.position.set(2.4, 3.8, 3.2);
      if (quality !== 'low' && renderer.shadowMap.enabled) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 0.5;
        keyLight.shadow.camera.far = 12;
        keyLight.shadow.camera.left = -3;
        keyLight.shadow.camera.right = 3;
        keyLight.shadow.camera.top = 3;
        keyLight.shadow.camera.bottom = -1;
      }
      scene.add(keyLight);

      lampLight = new THREE.PointLight(0xffcf6a, isDark ? 11.5 : 6.0, 6.8, 1.65);
      lampLight.position.set(-0.95, 1.48, 0.35);
      scene.add(lampLight);

      const rimFill = new THREE.DirectionalLight(isDark ? 0xf59e0b : 0x7dd3fc, isDark ? 0.72 : 0.55);
      rimFill.position.set(-2.5, 2.2, -1.5);
      scene.add(rimFill);

      // Full PBR Materials (Normal + Roughness + Baked Corner AO + Fresnel Glass/Brass)
      const woodNormal = getWoodNormalTexture(2, 1);
      const metalNormal = getBrushedMetalNormalTexture(2, 2);
      const metalRough = getBrushedMetalRoughnessTexture(2, 2);
      const cornerAo = getBakedCornerAoTexture();

      const woodMat = new THREE.MeshStandardMaterial({
        map: getWalnutWoodTexture(2, 1),
        normalMap: woodNormal,
        normalScale: new THREE.Vector2(0.65, 0.65),
        aoMap: cornerAo,
        aoMapIntensity: 0.55,
        roughness: 0.42,
        metalness: 0.08,
      });
      marbleMat = new THREE.MeshStandardMaterial({
        map: getMarbleTexture(isDark, 2, 1),
        aoMap: cornerAo,
        aoMapIntensity: 0.35,
        roughness: 0.16,
        metalness: 0.08,
        envMapIntensity: 1.4,
      });
      const brassMat = new THREE.MeshStandardMaterial({
        color: 0xe2ad42,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.35, 0.35),
        roughnessMap: metalRough,
        roughness: 0.22,
        metalness: 0.94,
        envMapIntensity: 1.6,
      });
      applyFresnelRimEnhancement(brassMat, {
        color: 0xffe094,
        intensity: 0.42,
        power: 2.6,
        cacheKey: 'cl_fresnel_station_brass',
      });

      const glassMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0xffe8c2 : 0xdbeafe,
        roughnessMap: getGlassRoughnessTexture(),
        roughness: 0.08,
        metalness: 0.16,
        transparent: true,
        opacity: 0.26,
        envMapIntensity: 1.65,
      });
      applyFresnelRimEnhancement(glassMat, {
        color: isDark ? 0xfcd34d : 0xe0f2fe,
        intensity: 0.78,
        power: 2.4,
        cacheKey: 'cl_fresnel_booth_glass',
      });

      wallMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x131e36 : 0xe0d1b8,
        aoMap: cornerAo,
        aoMapIntensity: 0.45,
        roughness: 0.78,
      });

      // =====================================================================
      // 1. GRAND STATION BACKDROP WALL, ARCHED WOOD FRAME, CLOCK & SIGNAGE
      // =====================================================================
      const backWall = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(8.0, 4.2, 0.2)), wallMat);
      backWall.position.set(0, 1.9, -1.35);
      backWall.receiveShadow = true;
      rootGroup.add(backWall);

      const wainscot = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(7.8, 1.25, 0.24)), woodMat);
      wainscot.position.set(0, 0.62, -1.32);
      rootGroup.add(wainscot);

      // Overhead Heritage Station Departure Signboard on back-right wall + Amber LED Bloom
      const boardFrame = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.68, 0.08), brassMat);
      boardFrame.position.set(1.55, 2.12, -1.2);
      rootGroup.add(boardFrame);
      const boardFace = new THREE.Mesh(
        new THREE.BoxGeometry(1.65, 0.58, 0.09),
        new THREE.MeshStandardMaterial({ color: 0x0b132b, roughness: 0.35 })
      );
      boardFace.position.set(1.55, 2.12, -1.19);
      rootGroup.add(boardFace);
      const amberLed = new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xf59e0b,
        emissiveIntensity: 2.2,
      });
      for (let r = 0; r < 3; r++) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.045, 0.02), amberLed);
        line.position.set(1.55, 2.26 - r * 0.14, -1.14);
        rootGroup.add(line);
      }

      // Grand Station Wall Clock on back-left wall
      const clockGroup = new THREE.Group();
      clockGroup.position.set(-1.42, 2.12, -1.19);
      const clockRim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.04, 12, 28), brassMat);
      clockGroup.add(clockRim);
      const clockDial = new THREE.Mesh(
        new THREE.CircleGeometry(0.3, 28),
        new THREE.MeshStandardMaterial({
          color: 0xfffbeb,
          emissive: 0xfde68a,
          emissiveIntensity: isDark ? 0.72 : 0.18,
        })
      );
      clockDial.position.z = 0.01;
      clockGroup.add(clockDial);

      const handMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3 });
      clockHourHand = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.16, 0.015), handMat);
      clockHourHand.geometry.translate(0, 0.06, 0);
      clockHourHand.position.z = 0.025;
      clockGroup.add(clockHourHand);

      clockMinHand = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.23, 0.015), handMat);
      clockMinHand.geometry.translate(0, 0.09, 0);
      clockMinHand.position.z = 0.032;
      clockGroup.add(clockMinHand);
      rootGroup.add(clockGroup);

      // =====================================================================
      // 2. WALNUT & MARBLE TICKET COUNTER + GLASS BOOTH + BRASS GRILLE
      // =====================================================================
      const counterBase = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(5.6, 0.98, 0.92)), woodMat);
      counterBase.position.set(0, 0.49, 0.42);
      counterBase.receiveShadow = true;
      rootGroup.add(counterBase);

      const counterTop = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(5.8, 0.09, 1.06)), marbleMat);
      counterTop.position.set(0, 1.02, 0.44);
      counterTop.receiveShadow = true;
      rootGroup.add(counterTop);

      const counterTrim = new THREE.Mesh(new THREE.BoxGeometry(5.82, 0.035, 0.04), brassMat);
      counterTrim.position.set(0, 1.03, 0.97);
      rootGroup.add(counterTrim);

      for (const sx of [-1.25, 1.25]) {
        const pillar = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.18, 2.2, 0.22)), woodMat);
        pillar.position.set(sx, 2.05, 0.28);
        rootGroup.add(pillar);

        const pShadow = createContactShadowMesh(0.42, 0.42, 0.45);
        pShadow.position.set(sx, 1.068, 0.28);
        rootGroup.add(pShadow);

        const glassPane = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.55, 0.03), glassMat);
        glassPane.position.set(sx + (sx < 0 ? -0.66 : 0.66), 1.85, 0.28);
        rootGroup.add(glassPane);

        for (let b = 0; b < 3; b++) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.15, 8), brassMat);
          bar.position.set(sx * 0.72 + (sx < 0 ? -b * 0.14 : b * 0.14), 1.65, 0.3);
          rootGroup.add(bar);
        }
      }

      const transomBar = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(2.72, 0.16, 0.24)), woodMat);
      transomBar.position.set(0, 2.48, 0.28);
      rootGroup.add(transomBar);
      const brassPlaque = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.12, 0.05), brassMat);
      brassPlaque.position.set(0, 2.48, 0.41);
      rootGroup.add(brassPlaque);

      // =====================================================================
      // 3. PHYSICAL TICKET BUNDLES, PAPER ROLL DISPENSER, BANKER'S LAMP & CONTACT SHADOWS
      // =====================================================================
      const bundleColors = [0x0ea5e9, 0xf59e0b, 0x10b981, 0xec4899, 0x8b5cf6];
      const paperTex = getTicketPaperTexture();
      bundleColors.forEach((hex, idx) => {
        const bx = -0.82 + idx * 0.34;
        const bz = 0.56 + (idx % 2) * 0.09;
        const stack = new THREE.Mesh(
          ensureUv2(new THREE.BoxGeometry(0.18, 0.08 + (idx % 3) * 0.025, 0.26)),
          new THREE.MeshStandardMaterial({
            map: paperTex,
            aoMap: cornerAo,
            aoMapIntensity: 0.35,
            color: hex,
            roughness: 0.65,
          })
        );
        stack.position.set(bx, 1.11, bz);
        stack.rotation.y = (idx - 2) * 0.08;
        stack.castShadow = true;
        rootGroup!.add(stack);

        const sShadow = createContactShadowMesh(0.32, 0.40, 0.42);
        sShadow.position.set(bx, 1.068, bz);
        sShadow.rotation.z = stack.rotation.y;
        rootGroup!.add(sShadow);
      });

      // Brass Paper Roll Ticket Dispenser + contact shadow
      const dispBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.24), brassMat);
      dispBase.position.set(0.92, 1.09, 0.45);
      rootGroup.add(dispBase);
      const dispShadow = createContactShadowMesh(0.38, 0.38, 0.46);
      dispShadow.position.set(0.92, 1.068, 0.45);
      rootGroup.add(dispShadow);
      const paperRoll = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 0.14, 18),
        new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.72 })
      );
      paperRoll.rotation.z = Math.PI / 2;
      paperRoll.position.set(0.92, 1.22, 0.45);
      rootGroup.add(paperRoll);

      // Emerald & Brass Banker's Desk Lamp + Selective Warm Golden/Emerald Halo + Contact Shadow
      const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.05, 16), brassMat);
      lampBase.position.set(-1.02, 1.09, 0.46);
      rootGroup.add(lampBase);
      const lShadow = createContactShadowMesh(0.34, 0.34, 0.48);
      lShadow.position.set(-1.02, 1.068, 0.46);
      rootGroup.add(lShadow);
      const lampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.36, 10), brassMat);
      lampStem.position.set(-1.02, 1.28, 0.46);
      rootGroup.add(lampStem);
      const lampShade = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.12, 0.22, 14),
        new THREE.MeshStandardMaterial({
          color: 0x047857,
          emissive: 0x10b981,
          emissiveIntensity: isDark ? 1.15 : 0.4,
          roughness: 0.22,
        })
      );
      lampShade.rotation.z = Math.PI / 2;
      lampShade.position.set(-0.96, 1.47, 0.46);
      rootGroup.add(lampShade);

      lampHalo = createBloomHaloSprite({
        color: 0xffd166,
        scale: 0.75,
        opacity: isDark ? 0.62 : 0.28,
      });
      lampHalo.position.set(-0.96, 1.40, 0.50);
      rootGroup.add(lampHalo);

      // =====================================================================
      // 4. BLENDER-AUTHORED RIGGED TICKET COUNTER ATTENDANT (`attendant.glb`) + SKIN SSS!
      // =====================================================================
      const attendantAsset = await loadGlbAsset('attendant');
      const inst = cloneGlbInstance(attendantAsset, {
        castShadow: renderer.shadowMap.enabled,
        receiveShadow: true,
        cloneMaterials: true,
        onMaterial: (mat, meshName) => {
          if (meshName.includes('Ticket')) {
            ticketMeshMat = mat;
            return;
          }
          // Applies warm Subsurface Scattering (SSS) to face, ears, and hands + PBR brass/uniform tuning!
          enhanceGlbCharacterMaterial(mat, meshName, { isDark });
        },
      });
      mixer = inst.mixer;
      actions = inst.actions;

      inst.root.position.set(0.0, 0.04, -0.26);
      inst.root.scale.setScalar(1.06);
      rootGroup.add(inst.root);

      playClip('Idle', 0.1, true);

      camera.position.copy(camPos);
      camera.lookAt(camLook);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      mixer?.update(dt);

      if (clockMinHand) clockMinHand.rotation.z = -elapsed * 0.12;
      if (clockHourHand) clockHourHand.rotation.z = -elapsed * 0.01 - 0.85;

      const state = sharedRef.current;

      if (state.tearing && state.tearSeqId !== lastTearSeqId) {
        lastTearSeqId = state.tearSeqId;
        if (ticketMeshMat && state.accentHex) {
          ticketMeshMat.color.set(state.accentHex);
        }
        playClip('ReachTearHandOver', 0.12, false);
      } else if (!state.tearing && tearBlend > 0.05 && actions.Idle && !actions.Idle.isRunning()) {
        playClip('Idle', 0.25, true);
      }

      const targetBlend = state.tearing ? 1 : 0;
      tearBlend += (targetBlend - tearBlend) * Math.min(1, dt * 5.0);

      const isNarrow = ctx.width / Math.max(ctx.height, 1) < 1.35;
      const baseZ = isNarrow ? 3.15 : 2.65;
      const swayX = Math.sin(elapsed * 0.55) * 0.06;

      camPos.set(
        swayX,
        THREE.MathUtils.lerp(1.56, 1.44, tearBlend),
        THREE.MathUtils.lerp(baseZ, baseZ - 0.58, tearBlend)
      );
      camLook.set(
        0,
        THREE.MathUtils.lerp(1.42, 1.24, tearBlend),
        THREE.MathUtils.lerp(-0.15, 0.35, tearBlend)
      );
      ctx.camera.position.copy(camPos);
      ctx.camera.lookAt(camLook);
    },

    onThemeChange(isDark: boolean, ctx: Scene3DContext) {
      applyTheme(isDark, ctx.renderer, ctx.scene);
    },

    dispose() {
      envTex?.dispose();
      if (rootGroup) disposeObject3D(rootGroup);
      mixer?.stopAllAction();
      mixer = null;
    },
  };
}
