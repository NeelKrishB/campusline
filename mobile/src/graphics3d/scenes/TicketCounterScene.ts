import * as THREE from 'three';
import {
  buildProceduralEnvMap,
  cloneGlbInstance,
  disposeObject3D,
  getMarbleTexture,
  getTicketPaperTexture,
  getWalnutWoodTexture,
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
 * Phase 5: 3D Grand Station Railway Ticket Office & Rigged Blender Attendant.
 * - Marble & walnut ticket counter, polished brass grille & lamp, stacked ticket bundles,
 *   paper roll dispenser, ticking station clock, glass booth partition & warm station lighting.
 * - Loads rigged `attendant.glb` (Idle & ReachTearHandOver skeletal clips).
 */
export function createTicketCounterController(
  sharedRef: { current: TicketCounterSharedState }
): Scene3DController {
  let rootGroup: THREE.Group | null = null;
  let envTex: THREE.Texture | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let actions: Record<string, THREE.AnimationAction> = {};
  let ticketMeshMat: THREE.MeshStandardMaterial | null = null;
  let clockMinHand: THREE.Mesh | null = null;
  let clockHourHand: THREE.Mesh | null = null;
  let wallMat: THREE.MeshStandardMaterial | null = null;
  let marbleMat: THREE.MeshStandardMaterial | null = null;
  let keyLight: THREE.DirectionalLight | null = null;
  let lampLight: THREE.PointLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;

  let lastTearSeqId = -1;
  let tearBlend = 0;

  const camPos = new THREE.Vector3(0.0, 1.56, 2.75);
  const camLook = new THREE.Vector3(0.0, 1.38, -0.1);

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
    scene.background = new THREE.Color(isDark ? 0x0b1224 : 0x2a2018);
    if (wallMat) {
      wallMat.color.setHex(isDark ? 0x16223d : 0xdcccb3);
    }
    if (marbleMat) {
      marbleMat.map = getMarbleTexture(isDark, 2, 1);
      marbleMat.needsUpdate = true;
    }
    if (hemiLight) {
      hemiLight.color.setHex(isDark ? 0x64748b : 0xfff4e0);
      hemiLight.groundColor.setHex(isDark ? 0x1a1410 : 0x5c4028);
      hemiLight.intensity = isDark ? 0.95 : 1.35;
    }
    if (keyLight) {
      keyLight.color.setHex(isDark ? 0xfcd34d : 0xfff8eb);
      keyLight.intensity = isDark ? 1.65 : 2.15;
    }
    if (lampLight) {
      lampLight.intensity = isDark ? 9.5 : 5.5;
    }
    const nextEnv = buildProceduralEnvMap(renderer, isDark);
    envTex?.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      scene.background = new THREE.Color(isDark ? 0x0b1224 : 0x2a2018);
      envTex = buildProceduralEnvMap(renderer, isDark);
      scene.environment = envTex;

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // Lighting: Warm Grand Station Architectural Key + Banker's Lamp + Soft Fill
      hemiLight = new THREE.HemisphereLight(isDark ? 0x64748b : 0xfff4e0, 0x3b2919, isDark ? 0.95 : 1.35);
      scene.add(hemiLight);

      keyLight = new THREE.DirectionalLight(isDark ? 0xfcd34d : 0xfff8eb, isDark ? 1.65 : 2.15);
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

      lampLight = new THREE.PointLight(0xffcf70, isDark ? 9.5 : 5.5, 6.5, 1.8);
      lampLight.position.set(-0.95, 1.48, 0.35);
      scene.add(lampLight);

      const rimFill = new THREE.DirectionalLight(0x7dd3fc, 0.55);
      rimFill.position.set(-2.5, 2.2, -1.5);
      scene.add(rimFill);

      // Shared PBR materials
      const woodMat = new THREE.MeshStandardMaterial({
        map: getWalnutWoodTexture(2, 1),
        roughness: 0.42,
        metalness: 0.08,
      });
      marbleMat = new THREE.MeshStandardMaterial({
        map: getMarbleTexture(isDark, 2, 1),
        roughness: 0.18,
        metalness: 0.06,
      });
      const brassMat = new THREE.MeshStandardMaterial({
        color: 0xd9a034,
        roughness: 0.22,
        metalness: 0.92,
      });
      const glassMat = new THREE.MeshStandardMaterial({
        color: 0xdbeafe,
        roughness: 0.06,
        metalness: 0.18,
        transparent: true,
        opacity: 0.26,
        envMapIntensity: 1.5,
      });
      wallMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x16223d : 0xdcccb3,
        roughness: 0.78,
      });

      // =====================================================================
      // 1. GRAND STATION BACKDROP WALL, ARCHED WOOD FRAME, CLOCK & SIGNAGE
      // =====================================================================
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(8.0, 4.2, 0.2), wallMat);
      backWall.position.set(0, 1.9, -1.35);
      backWall.receiveShadow = true;
      rootGroup.add(backWall);

      // Mahogany wainscot paneling behind the attendant
      const wainscot = new THREE.Mesh(new THREE.BoxGeometry(7.8, 1.25, 0.24), woodMat);
      wainscot.position.set(0, 0.62, -1.32);
      rootGroup.add(wainscot);

      // Overhead Heritage Station Departure Signboard on back-right wall
      const boardFrame = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.68, 0.08), brassMat);
      boardFrame.position.set(1.55, 2.12, -1.20);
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
        emissiveIntensity: 1.9,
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
        new THREE.CircleGeometry(0.30, 28),
        new THREE.MeshStandardMaterial({
          color: 0xfffbeb,
          emissive: 0xfef3c7,
          emissiveIntensity: isDark ? 0.6 : 0.15,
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
      const counterBase = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.98, 0.92), woodMat);
      counterBase.position.set(0, 0.49, 0.42);
      counterBase.receiveShadow = true;
      rootGroup.add(counterBase);

      const counterTop = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.09, 1.06), marbleMat);
      counterTop.position.set(0, 1.02, 0.44);
      counterTop.receiveShadow = true;
      rootGroup.add(counterTop);

      // Brass edge trim along marble counter front
      const counterTrim = new THREE.Mesh(new THREE.BoxGeometry(5.82, 0.035, 0.04), brassMat);
      counterTrim.position.set(0, 1.03, 0.97);
      rootGroup.add(counterTrim);

      // Left & Right Walnut Booth Pillars + Frosted Glass Side Panels + Brass Grille Bars
      for (const sx of [-1.25, 1.25]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.2, 0.22), woodMat);
        pillar.position.set(sx, 2.05, 0.28);
        rootGroup.add(pillar);

        const glassPane = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.55, 0.03), glassMat);
        glassPane.position.set(sx + (sx < 0 ? -0.66 : 0.66), 1.85, 0.28);
        rootGroup.add(glassPane);

        // 3 Vertical Brass Security Grille Bars on each side of the pass-through window
        for (let b = 0; b < 3; b++) {
          const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.15, 8), brassMat);
          bar.position.set(sx * 0.72 + (sx < 0 ? -b * 0.14 : b * 0.14), 1.65, 0.30);
          rootGroup.add(bar);
        }
      }

      // Arched Brass Transom Header spanning above the ticket attendant!
      const transomBar = new THREE.Mesh(new THREE.BoxGeometry(2.72, 0.16, 0.24), woodMat);
      transomBar.position.set(0, 2.48, 0.28);
      rootGroup.add(transomBar);
      const brassPlaque = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.12, 0.05), brassMat);
      brassPlaque.position.set(0, 2.48, 0.41);
      rootGroup.add(brassPlaque);

      // =====================================================================
      // 3. PHYSICAL TICKET BUNDLES, PAPER ROLL DISPENSER & BANKER'S LAMP
      // =====================================================================
      const bundleColors = [0x0ea5e9, 0xf59e0b, 0x10b981, 0xec4899, 0x8b5cf6];
      const paperTex = getTicketPaperTexture();
      bundleColors.forEach((hex, idx) => {
        const bx = -0.82 + idx * 0.34;
        const bz = 0.56 + (idx % 2) * 0.09;
        const stack = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.08 + (idx % 3) * 0.025, 0.26),
          new THREE.MeshStandardMaterial({ map: paperTex, color: hex, roughness: 0.65 })
        );
        stack.position.set(bx, 1.11, bz);
        stack.rotation.y = (idx - 2) * 0.08;
        stack.castShadow = true;
        rootGroup!.add(stack);
      });

      // Brass Paper Roll Ticket Dispenser (on right side of counter)
      const dispBase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.24), brassMat);
      dispBase.position.set(0.92, 1.09, 0.45);
      rootGroup.add(dispBase);
      const paperRoll = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 0.14, 18),
        new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.72 })
      );
      paperRoll.rotation.z = Math.PI / 2;
      paperRoll.position.set(0.92, 1.22, 0.45);
      rootGroup.add(paperRoll);

      // Emerald & Brass Banker's Desk Lamp (on left side of counter)
      const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.05, 16), brassMat);
      lampBase.position.set(-1.02, 1.09, 0.46);
      rootGroup.add(lampBase);
      const lampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.36, 10), brassMat);
      lampStem.position.set(-1.02, 1.28, 0.46);
      rootGroup.add(lampStem);
      const lampShade = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.12, 0.22, 14),
        new THREE.MeshStandardMaterial({
          color: 0x047857,
          emissive: 0x10b981,
          emissiveIntensity: isDark ? 0.9 : 0.35,
          roughness: 0.25,
        })
      );
      lampShade.rotation.z = Math.PI / 2;
      lampShade.position.set(-0.96, 1.47, 0.46);
      rootGroup.add(lampShade);

      // =====================================================================
      // 4. BLENDER-AUTHORED RIGGED TICKET COUNTER ATTENDANT (`attendant.glb`)
      // =====================================================================
      const attendantAsset = await loadGlbAsset('attendant');
      const inst = cloneGlbInstance(attendantAsset, { castShadow: true, receiveShadow: true });
      mixer = inst.mixer;
      actions = inst.actions;

      // Locate ticket stub mesh material so we tint it dynamically to the selected club's color!
      inst.root.traverse((obj) => {
        if (obj.name.includes('Ticket') && (obj as THREE.Mesh).isMesh) {
          const m = (obj as THREE.Mesh).material;
          if (!Array.isArray(m) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            ticketMeshMat = (m as THREE.MeshStandardMaterial).clone();
            (obj as THREE.Mesh).material = ticketMeshMat;
          }
        }
      });

      // Stand attendant naturally behind counter facing viewer (+Z in glTF!)
      inst.root.position.set(0.0, 0.04, -0.26);
      inst.root.scale.setScalar(1.06);
      rootGroup.add(inst.root);

      playClip('Idle', 0.1, true);

      camera.position.copy(camPos);
      camera.lookAt(camLook);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      mixer?.update(dt);

      // Animate station clock hands smoothly
      if (clockMinHand) clockMinHand.rotation.z = -elapsed * 0.12;
      if (clockHourHand) clockHourHand.rotation.z = -elapsed * 0.01 - 0.85;

      const state = sharedRef.current;

      // Trigger full skeletal Reach -> Tear -> HandOver animation whenever a club is selected!
      if (state.tearing && state.tearSeqId !== lastTearSeqId) {
        lastTearSeqId = state.tearSeqId;
        if (ticketMeshMat && state.accentHex) {
          ticketMeshMat.color.set(state.accentHex);
        }
        playClip('ReachTearHandOver', 0.12, false);
      } else if (!state.tearing && tearBlend > 0.05 && actions.Idle && !actions.Idle.isRunning()) {
        playClip('Idle', 0.25, true);
      }

      // Smooth subtle camera push-in as attendant hands the torn ticket toward camera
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
