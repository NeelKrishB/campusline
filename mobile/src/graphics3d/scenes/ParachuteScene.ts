import * as THREE from 'three';
import {
  cloneGlbInstance,
  createDayNightRig,
  disposeObject3D,
  getBuildingFacadeTexture,
  getPlatformConcreteTexture,
  getTicketPaperTexture,
  getWaterNormalTexture,
  loadGlbAsset,
  type DayNightLightRig,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

export interface ParachuteSeqCallbacks {
  onPhaseChange?: (phase: 'jump' | 'descend' | 'landed' | 'wallet') => void;
  onSequenceComplete?: () => void;
}

const SEQ_DURATION = 3.85; // 3.85 seconds total (matches 3-4s requirement)

/**
 * Phase 4: Complete 3D Parachutist Booking Confirmation Sequence.
 * Uses Blender-authored rigged `parachutist.glb` (Jump -> Deploy -> Descend -> Land clips
 * with 10-cell canopy + 12 skinned suspension lines anchored to harness) and `london_eye_capsule.glb`.
 */
export function createParachuteSequenceController(
  callbacks: ParachuteSeqCallbacks
): Scene3DController {
  let lightRig: DayNightLightRig | null = null;
  let rootGroup: THREE.Group | null = null;
  let jumperRoot: THREE.Object3D | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let actions: Record<string, THREE.AnimationAction> = {};
  let podDoorMesh: THREE.Mesh | null = null;
  let ticketGroup: THREE.Group | null = null;
  let ticketUpperHalf: THREE.Mesh | null = null;
  let waterNormal: THREE.DataTexture | null = null;

  let seqTime = 0;
  let currentStage: 'none' | 'jump' | 'deploy' | 'descend' | 'land' = 'none';
  let emittedUiPhase: string = '';
  let finished = false;

  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();

  const playClip = (name: string, fade = 0.14, loop = false) => {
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

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      lightRig = createDayNightRig(scene, renderer, isDark, quality !== 'low', 180);

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // =====================================================================
      // 1. CITY, THAMES RIVER & SOUTH BANK LANDING PLAZA BELOW
      // =====================================================================
      waterNormal = getWaterNormalTexture(16, 12);
      const waterMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x07152e : 0x1b6ca8,
        roughness: isDark ? 0.13 : 0.19,
        metalness: isDark ? 0.8 : 0.6,
        normalMap: waterNormal,
        normalScale: new THREE.Vector2(0.5, 0.5),
      });
      const river = new THREE.Mesh(new THREE.PlaneGeometry(220, 140), waterMat);
      river.rotation.x = -Math.PI / 2;
      river.position.set(0, -0.35, -35);
      rootGroup.add(river);

      // South Bank granite landing plaza at y = 0
      const plazaMat = new THREE.MeshStandardMaterial({
        map: getPlatformConcreteTexture(isDark, 6, 6),
        color: isDark ? 0x64748b : 0xddd4c6,
        roughness: 0.78,
      });
      const plaza = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.2, 0.8, 36), plazaMat);
      plaza.position.set(0, -0.4, 0);
      plaza.receiveShadow = true;
      rootGroup.add(plaza);

      // Decorative compass landing emblem on plaza floor
      const brassMat = new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.28, metalness: 0.86 });
      const padRing = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.35, 36), brassMat);
      padRing.rotation.x = -Math.PI / 2;
      padRing.position.set(0, 0.02, 0);
      rootGroup.add(padRing);

      // Surrounding London skyline silhouettes framing the aerial drop
      const facadeMat = new THREE.MeshStandardMaterial({
        map: getBuildingFacadeTexture(isDark, 2, 4),
        emissive: new THREE.Color(isDark ? 0xffc670 : 0x000000),
        emissiveMap: isDark ? getBuildingFacadeTexture(true, 2, 4) : null,
        emissiveIntensity: isDark ? 0.75 : 0.0,
        roughness: 0.58,
      });
      const cityCount = 32;
      const cityInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), facadeMat, cityCount);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < cityCount; i++) {
        const ang = -Math.PI * 0.92 + (i / cityCount) * Math.PI * 0.84;
        const dist = 28 + (i % 4) * 11;
        const h = 8 + ((i * 11) % 18);
        dummy.position.set(Math.cos(ang) * dist, h * 0.5 - 0.3, Math.sin(ang) * dist - 6);
        dummy.scale.set(4.5 + (i % 3) * 1.4, h, 4.5 + ((i + 1) % 3) * 1.2);
        dummy.rotation.set(0, -ang, 0);
        dummy.updateMatrix();
        cityInst.setMatrixAt(i, dummy.matrix);
      }
      rootGroup.add(cityInst);

      // =====================================================================
      // 2. LAUNCH FERRIS WHEEL CAPSULE HIGH AT y = 21m WITH SLIDING GLASS DOOR
      // =====================================================================
      const [capsuleAsset, paraAsset] = await Promise.all([
        loadGlbAsset('london_eye_capsule'),
        loadGlbAsset('parachutist'),
      ]);

      const { root: launchPod } = cloneGlbInstance(capsuleAsset);
      launchPod.position.set(-1.4, 21.0, -0.5);
      launchPod.scale.setScalar(1.9);
      rootGroup.add(launchPod);

      // Dedicated sliding glass boarding door panel on the capsule side
      const doorMat = new THREE.MeshStandardMaterial({
        color: 0xbae6fd,
        roughness: 0.12,
        metalness: 0.45,
        transparent: true,
        opacity: 0.72,
      });
      podDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.85, 0.08), doorMat);
      podDoorMesh.position.set(-1.4, 20.9, 0.82);
      rootGroup.add(podDoorMesh);

      // =====================================================================
      // 3. BLENDER-AUTHORED RIGGED 3D PARACHUTIST WITH CANOPY & 12 CONNECTED LINES
      // =====================================================================
      const inst = cloneGlbInstance(paraAsset, { castShadow: true, receiveShadow: false });
      jumperRoot = inst.root;
      mixer = inst.mixer;
      actions = inst.actions;
      jumperRoot.position.set(-1.1, 20.1, 0.2);
      jumperRoot.scale.setScalar(1.05);
      rootGroup.add(jumperRoot);

      // =====================================================================
      // 4. 3D FOLDING CONFIRMATION SHEET / BOARDING TICKET (Revealed on Landing!)
      // =====================================================================
      ticketGroup = new THREE.Group();
      ticketGroup.visible = false;
      const paperMat = new THREE.MeshStandardMaterial({
        map: getTicketPaperTexture(),
        roughness: 0.55,
        metalness: 0.12,
        side: THREE.DoubleSide,
      });
      // Lower half stays anchored; upper half hinges along middle perforation crease!
      const lowerHalf = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.65), paperMat);
      lowerHalf.position.set(0, -0.325, 0);
      ticketGroup.add(lowerHalf);

      const upperGeo = new THREE.PlaneGeometry(1.9, 0.65);
      upperGeo.translate(0, 0.325, 0); // pivot along bottom fold line!
      ticketUpperHalf = new THREE.Mesh(upperGeo, paperMat);
      ticketGroup.add(ticketUpperHalf);

      ticketGroup.position.set(0, 1.35, 1.6);
      rootGroup.add(ticketGroup);

      camera.position.set(2.4, 21.2, 6.2);
      camera.lookAt(-0.6, 20.4, 0);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      if (waterNormal) {
        waterNormal.offset.x = (elapsed * 0.02) % 1;
      }
      if (finished) return;

      seqTime += dt;
      mixer?.update(dt);

      // Stage 1: 0.00 - 0.52s — Capsule door slides open & Parachutist leaps out!
      if (seqTime < 0.52) {
        if (currentStage !== 'jump') {
          currentStage = 'jump';
          playClip('Jump', 0.05, false);
          if (emittedUiPhase !== 'jump') {
            emittedUiPhase = 'jump';
            callbacks.onPhaseChange?.('jump');
          }
        }
        const t = Math.min(1, seqTime / 0.52);
        const ease = 1 - Math.pow(1 - t, 3);
        if (podDoorMesh) {
          podDoorMesh.position.x = -1.4 - ease * 1.35;
        }
        if (jumperRoot) {
          jumperRoot.position.set(
            THREE.MathUtils.lerp(-1.1, 0.0, ease),
            THREE.MathUtils.lerp(20.2, 17.6, t * t),
            THREE.MathUtils.lerp(0.2, 1.2, ease)
          );
          jumperRoot.rotation.y = THREE.MathUtils.lerp(0.2, 0.0, ease);
        }
        camPos.set(2.2 + ease * 1.4, THREE.MathUtils.lerp(21.2, 18.8, ease), 6.2 + ease * 1.8);
        camLook.set(jumperRoot ? jumperRoot.position.x : 0, jumperRoot ? jumperRoot.position.y + 0.8 : 19, 0.4);
      }
      // Stage 2: 0.52 - 1.18s — Parachute Canopy Deploys & Blossoms Overhead!
      else if (seqTime < 1.18) {
        if (currentStage !== 'deploy') {
          currentStage = 'deploy';
          playClip('Deploy', 0.1, false);
          if (emittedUiPhase !== 'descend') {
            emittedUiPhase = 'descend';
            callbacks.onPhaseChange?.('descend');
          }
        }
        const t = (seqTime - 0.52) / 0.66;
        const y = THREE.MathUtils.lerp(17.6, 11.4, t);
        if (jumperRoot) {
          jumperRoot.position.set(Math.sin(t * Math.PI) * 0.65, y, THREE.MathUtils.lerp(1.2, 0.6, t));
        }
        camPos.set(3.4 - t * 0.8, y + 2.2, 8.4 + t * 1.4);
        camLook.set(0, y + 1.5, 0.2);
      }
      // Stage 3: 1.18 - 2.55s — Smooth Gliding Descent Over London & River!
      else if (seqTime < 2.55) {
        if (currentStage !== 'descend') {
          currentStage = 'descend';
          playClip('Descend', 0.18, true);
        }
        const t = (seqTime - 1.18) / 1.37;
        const easeOut = 1 - Math.pow(1 - t, 1.35);
        const y = THREE.MathUtils.lerp(11.4, 0.0, easeOut);
        const swayX = Math.sin(t * Math.PI * 2.1) * (1.25 * (1 - t * 0.75));
        if (jumperRoot) {
          jumperRoot.position.set(swayX, y, THREE.MathUtils.lerp(0.6, 0.0, t));
          jumperRoot.rotation.z = -Math.cos(t * Math.PI * 2.1) * 0.09 * (1 - t);
        }
        camPos.set(swayX * 0.5 + 2.1 * (1 - t * 0.55), Math.max(2.1, y + 2.6 - t * 0.7), THREE.MathUtils.lerp(9.8, 5.8, t));
        camLook.set(swayX * 0.4, Math.max(1.2, y + 1.4), 0);
      }
      // Stage 4: 2.55 - 3.85s — Natural Touchdown, Booking Sheet Unfolds, Folds Into Wallet Ticket!
      else {
        if (currentStage !== 'land') {
          currentStage = 'land';
          playClip('Land', 0.12, false);
          if (emittedUiPhase !== 'landed') {
            emittedUiPhase = 'landed';
            callbacks.onPhaseChange?.('landed');
          }
        }
        const t = Math.min(1, (seqTime - 2.55) / 1.3);
        if (jumperRoot) {
          jumperRoot.position.set(0, 0, 0);
          jumperRoot.rotation.z = 0;
        }

        if (ticketGroup && ticketUpperHalf) {
          ticketGroup.visible = true;
          if (t < 0.45) {
            // Rise and present Booking Confirmed sheet
            const p = t / 0.45;
            const s = THREE.MathUtils.lerp(0.15, 1.05, 1 - Math.pow(1 - p, 3));
            ticketGroup.scale.setScalar(s);
            ticketGroup.position.set(0, THREE.MathUtils.lerp(0.9, 1.48, p), 1.9);
            ticketGroup.rotation.set(0, 0, 0);
            ticketUpperHalf.rotation.x = 0;
          } else if (t < 0.75) {
            // Fold cleanly along the center perforation into a sleek Apple Wallet pass!
            if (emittedUiPhase !== 'wallet') {
              emittedUiPhase = 'wallet';
              callbacks.onPhaseChange?.('wallet');
            }
            const p = (t - 0.45) / 0.30;
            ticketUpperHalf.rotation.x = p * Math.PI * 0.96;
            ticketGroup.rotation.y = p * 0.28;
          } else {
            // Glide smoothly down toward the Wallet tab!
            const p = (t - 0.75) / 0.25;
            ticketUpperHalf.rotation.x = Math.PI * 0.96;
            ticketGroup.position.set(p * 1.4, 1.48 - p * 3.1, 1.9 + p * 1.5);
            ticketGroup.scale.setScalar(THREE.MathUtils.lerp(1.05, 0.28, p));
          }
        }

        camPos.set(0.7 * (1 - t * 0.4), 1.95, 5.4 - t * 0.5);
        camLook.set(0, 1.35, 0.5);

        if (seqTime >= SEQ_DURATION && !finished) {
          finished = true;
          callbacks.onSequenceComplete?.();
        }
      }

      ctx.camera.position.lerp(camPos, Math.min(1, dt * 10));
      ctx.camera.lookAt(camLook);
    },

    onThemeChange(isDark: boolean, ctx: Scene3DContext) {
      lightRig?.updateTheme(isDark, ctx.renderer);
    },

    dispose() {
      lightRig?.dispose();
      if (rootGroup) disposeObject3D(rootGroup);
      mixer?.stopAllAction();
      mixer = null;
    },
  };
}
