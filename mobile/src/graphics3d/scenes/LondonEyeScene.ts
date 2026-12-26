import * as THREE from 'three';
import {
  cloneGlbInstance,
  createDayNightRig,
  disposeObject3D,
  getBuildingFacadeTexture,
  getPlatformConcreteTexture,
  getWaterNormalTexture,
  loadGlbAsset,
  type DayNightLightRig,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

export interface LondonEyeSharedState {
  /** Continuous float pod index driven directly by PanResponder/spring (read in rAF with ZERO React re-renders). */
  wheelPos: number;
  /** Number of events currently loaded on the wheel. */
  eventCount: number;
  /** True when 0 events match current filters -> camera swings smoothly to iconic front-facing view. */
  emptyMode: boolean;
  /** 0..1 zoom-in progress when tapping the active capsule. */
  zoomProgress: number;
  /** Optional accent color hex of currently selected pod's club. */
  activeAccentHex: string;
}

interface RiverboatEntry {
  group: THREE.Group;
  speed: number;
  dir: number;
  zLane: number;
  xLimit: number;
  bobPhase: number;
}

interface CloudEntry {
  group: THREE.Group;
  speed: number;
  xLimit: number;
}

const CAPSULE_COUNT = 24; // 24 evenly distributed 3D capsules around the giant rim (clean spacing & 60fps)
const WHEEL_RADIUS = 11.4;
const WHEEL_CENTER = new THREE.Vector3(-4.2, 13.0, -2.0);
const RAD_PER_POD = (Math.PI * 2) / CAPSULE_COUNT;

export function createLondonEyeController(
  sharedRef: { current: LondonEyeSharedState }
): Scene3DController {
  let lightRig: DayNightLightRig | null = null;
  let rootGroup: THREE.Group | null = null;
  let wheelRotor: THREE.Group | null = null;
  const capsuleHolders: THREE.Group[] = [];
  let highlightRing: THREE.Mesh | null = null;
  let highlightMat: THREE.MeshStandardMaterial | null = null;

  let waterMat: THREE.MeshStandardMaterial | null = null;
  let waterNormal: THREE.DataTexture | null = null;
  let nightLightsGroup: THREE.Group | null = null;
  let facadeMat: THREE.MeshStandardMaterial | null = null;
  let rimBulbMat: THREE.MeshStandardMaterial | null = null;
  let clockFaceMat: THREE.MeshStandardMaterial | null = null;
  let bridgeLampMat: THREE.MeshStandardMaterial | null = null;
  let boatCabinMat: THREE.MeshStandardMaterial | null = null;
  let cloudMat: THREE.MeshStandardMaterial | null = null;

  const boats: RiverboatEntry[] = [];
  const clouds: CloudEntry[] = [];

  // Smooth camera state (interpolated per frame with zero React re-renders)
  const camPos = new THREE.Vector3(11.8, 12.6, 17.5);
  const camLook = new THREE.Vector3(-2.6, 11.6, -2.5);
  const targetCamPos = new THREE.Vector3();
  const targetCamLook = new THREE.Vector3();
  let smoothWheelAngle = 0;
  let emptyBlend = 0;

  const applyThemeMaterials = (isDark: boolean) => {
    if (waterMat) {
      waterMat.color.setHex(isDark ? 0x07152e : 0x1b6ca8);
      waterMat.roughness = isDark ? 0.12 : 0.18;
      waterMat.metalness = isDark ? 0.82 : 0.62;
    }
    if (facadeMat) {
      facadeMat.map = getBuildingFacadeTexture(isDark, 2, 4);
      facadeMat.emissive.setHex(isDark ? 0xffc670 : 0x000000);
      facadeMat.emissiveMap = isDark ? getBuildingFacadeTexture(true, 2, 4) : null;
      facadeMat.emissiveIntensity = isDark ? 0.72 : 0.0;
      facadeMat.needsUpdate = true;
    }
    if (rimBulbMat) {
      rimBulbMat.color.setHex(isDark ? 0xfef08a : 0xe2e8f0);
      rimBulbMat.emissive.setHex(isDark ? 0xf59e0b : 0x38bdf8);
      rimBulbMat.emissiveIntensity = isDark ? 2.4 : 0.15;
    }
    if (clockFaceMat) {
      clockFaceMat.emissiveIntensity = isDark ? 2.6 : 0.45;
    }
    if (bridgeLampMat) {
      bridgeLampMat.emissiveIntensity = isDark ? 3.2 : 0.15;
    }
    if (boatCabinMat) {
      boatCabinMat.emissiveIntensity = isDark ? 2.1 : 0.12;
    }
    if (cloudMat) {
      cloudMat.color.setHex(isDark ? 0x1e2c4a : 0xf8fbff);
      cloudMat.opacity = isDark ? 0.42 : 0.88;
    }
    if (nightLightsGroup) {
      nightLightsGroup.visible = isDark;
    }
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      lightRig = createDayNightRig(scene, renderer, isDark, quality !== 'low', 220);

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // =====================================================================
      // 1. THAMES RIVER WATER & SOUTH BANK EMBANKMENT
      // =====================================================================
      waterNormal = getWaterNormalTexture(20, 14);
      waterMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x07152e : 0x1b6ca8,
        roughness: isDark ? 0.12 : 0.18,
        metalness: isDark ? 0.82 : 0.62,
        normalMap: waterNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        envMapIntensity: 1.45,
      });
      const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(280, 170), waterMat);
      waterMesh.rotation.x = -Math.PI / 2;
      waterMesh.position.set(0, 0, -28);
      waterMesh.receiveShadow = true;
      rootGroup.add(waterMesh);

      // South Bank granite embankment & promenade deck
      const stoneTex = getPlatformConcreteTexture(isDark, 14, 4);
      const bankMat = new THREE.MeshStandardMaterial({
        map: stoneTex,
        color: isDark ? 0x64748b : 0xd6cfc2,
        roughness: 0.82,
      });
      const southBank = new THREE.Mesh(new THREE.BoxGeometry(110, 2.2, 18), bankMat);
      southBank.position.set(-4, 0.6, 5.8);
      southBank.receiveShadow = true;
      rootGroup.add(southBank);

      // Granite seawall coping ledge & iron riverside railings
      const railMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.75 });
      const railBar = new THREE.Mesh(new THREE.BoxGeometry(108, 0.12, 0.12), railMat);
      railBar.position.set(-4, 2.35, -3.0);
      rootGroup.add(railBar);

      // Instanced leafy London plane trees along the South Bank promenade
      const treePositions = [-22, -16, -11, 5.5, 11.5, 17.5, 24];
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.8, 8);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b382a, roughness: 0.9 });
      const foliageGeo = new THREE.DodecahedronGeometry(1.55, 1);
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x2d5a36, roughness: 0.85 });
      const trunksInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const leavesInst = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length * 2);
      const dummy = new THREE.Object3D();
      treePositions.forEach((tx, idx) => {
        dummy.position.set(tx, 3.0, 2.8 + (idx % 2) * 1.4);
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, idx * 0.7, 0);
        dummy.updateMatrix();
        trunksInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tx, 4.7, 2.8 + (idx % 2) * 1.4);
        dummy.scale.set(1.15, 0.92, 1.05);
        dummy.updateMatrix();
        leavesInst.setMatrixAt(idx * 2, dummy.matrix);

        dummy.position.set(tx + 0.55, 5.5, 2.5 + (idx % 2) * 1.4);
        dummy.scale.set(0.85, 0.75, 0.85);
        dummy.updateMatrix();
        leavesInst.setMatrixAt(idx * 2 + 1, dummy.matrix);
      });
      rootGroup.add(trunksInst, leavesInst);

      // =====================================================================
      // 2. FULL 3D LONDON EYE STRUCTURE (CANTILEVERED A-FRAME, TRUSS RIM, SPOKES, 24 GLB CAPSULES)
      // =====================================================================
      const eyeGroup = new THREE.Group();
      eyeGroup.position.copy(WHEEL_CENTER);
      rootGroup.add(eyeGroup);

      const whiteSteelMat = new THREE.MeshStandardMaterial({
        color: 0xeff3f8,
        roughness: 0.26,
        metalness: 0.76,
      });
      const darkSteelMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        roughness: 0.35,
        metalness: 0.84,
      });
      const cableMat = new THREE.MeshStandardMaterial({
        color: 0xdbeafe,
        roughness: 0.3,
        metalness: 0.82,
      });

      // Iconic Cantilevered Twin A-Frame Legs angled down to South Bank piers (+Z side!)
      const legOffsets = [-3.6, 3.6];
      const footZ = 8.4;
      const footY = -WHEEL_CENTER.y + 1.4;
      for (const lx of legOffsets) {
        const start = new THREE.Vector3(lx * 0.14, 0, 1.15);
        const end = new THREE.Vector3(lx, footY, footZ);
        const diff = new THREE.Vector3().subVectors(end, start);
        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(0.42, 0.62, diff.length(), 14),
          whiteSteelMat
        );
        leg.position.copy(start).addScaledVector(diff, 0.5);
        leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.clone().normalize());
        leg.castShadow = true;
        eyeGroup.add(leg);

        // Concrete riverside caisson pier base + grounded contact shadow disc
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.35, 2.2, 12), bankMat);
        pier.position.set(lx, footY - 0.5, footZ);
        eyeGroup.add(pier);

        const pierShadow = new THREE.Mesh(
          new THREE.CircleGeometry(1.85, 16),
          new THREE.MeshBasicMaterial({
            color: 0x050814,
            transparent: true,
            opacity: 0.28,
            depthWrite: false,
          })
        );
        pierShadow.rotation.x = -Math.PI / 2;
        pierShadow.position.set(lx, footY + 0.32, footZ);
        eyeGroup.add(pierShadow);

        // Diagonal tension backstay steel cables anchoring the hub behind the A-frame
        const anchor = new THREE.Vector3(lx * 1.45, footY + 0.2, footZ + 5.8);
        const cDiff = new THREE.Vector3().subVectors(anchor, start);
        const backstay = new THREE.Mesh(
          new THREE.CylinderGeometry(0.08, 0.08, cDiff.length(), 8),
          darkSteelMat
        );
        backstay.position.copy(start).addScaledVector(cDiff, 0.5);
        backstay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cDiff.clone().normalize());
        eyeGroup.add(backstay);
      }

      // Cross-beam tying the A-frame legs together
      const aBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 4.6, 12), whiteSteelMat);
      aBrace.rotation.z = Math.PI / 2;
      aBrace.position.set(0, -6.2, 5.2);
      eyeGroup.add(aBrace);

      // Massive central horizontal spindle & hub
      const spindle = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.05, 4.4, 24), whiteSteelMat);
      spindle.rotation.x = Math.PI / 2;
      spindle.position.set(0, 0, 0.6);
      eyeGroup.add(spindle);

      const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.38, 0.55, 24), darkSteelMat);
      hubCap.rotation.x = Math.PI / 2;
      hubCap.position.set(0, 0, -0.4);
      eyeGroup.add(hubCap);

      // Rotating Wheel Assembly
      wheelRotor = new THREE.Group();
      eyeGroup.add(wheelRotor);

      // 3-chord triangulated tubular steel rim (Outer rim + Front & Rear inner chords)
      const outerRim = new THREE.Mesh(
        new THREE.TorusGeometry(WHEEL_RADIUS, 0.24, 14, 96),
        whiteSteelMat
      );
      outerRim.castShadow = true;
      wheelRotor.add(outerRim);

      const innerFrontRim = new THREE.Mesh(
        new THREE.TorusGeometry(WHEEL_RADIUS - 0.92, 0.16, 12, 84),
        whiteSteelMat
      );
      innerFrontRim.position.z = 0.68;
      wheelRotor.add(innerFrontRim);

      const innerRearRim = new THREE.Mesh(
        new THREE.TorusGeometry(WHEEL_RADIUS - 0.92, 0.16, 12, 84),
        whiteSteelMat
      );
      innerRearRim.position.z = -0.68;
      wheelRotor.add(innerRearRim);

      // Instanced diagonal steel truss struts linking outer rim to front & rear chords (144 struts in 1 draw call!)
      const trussSteps = 72;
      const strutGeo = new THREE.CylinderGeometry(0.055, 0.055, 1.0, 6);
      const strutInst = new THREE.InstancedMesh(strutGeo, whiteSteelMat, trussSteps * 2);
      const pOuter = new THREE.Vector3();
      const pInner = new THREE.Vector3();
      const strutDiff = new THREE.Vector3();
      const upVec = new THREE.Vector3(0, 1, 0);
      const qTmp = new THREE.Quaternion();
      const mTmp = new THREE.Matrix4();
      const sTmp = new THREE.Vector3();

      for (let i = 0; i < trussSteps; i++) {
        const a0 = (i / trussSteps) * Math.PI * 2;
        const a1 = ((i + 0.5) / trussSteps) * Math.PI * 2;
        pOuter.set(Math.cos(a0) * WHEEL_RADIUS, Math.sin(a0) * WHEEL_RADIUS, 0);

        for (let side = 0; side < 2; side++) {
          const zSign = side === 0 ? 0.68 : -0.68;
          pInner.set(Math.cos(a1) * (WHEEL_RADIUS - 0.92), Math.sin(a1) * (WHEEL_RADIUS - 0.92), zSign);
          strutDiff.subVectors(pInner, pOuter);
          const len = strutDiff.length();
          qTmp.setFromUnitVectors(upVec, strutDiff.clone().normalize());
          sTmp.set(1, len, 1);
          mTmp.compose(
            pOuter.clone().addScaledVector(strutDiff, 0.5),
            qTmp,
            sTmp
          );
          strutInst.setMatrixAt(i * 2 + side, mTmp);
        }
      }
      wheelRotor.add(strutInst);

      // 64 Tensioned Radial Steel Spoke Cables fanned from front/rear spindle hubs to rim (1 draw call!)
      const spokeCount = 32;
      const spokeGeo = new THREE.CylinderGeometry(0.028, 0.028, 1.0, 6);
      const spokeInst = new THREE.InstancedMesh(spokeGeo, cableMat, spokeCount * 2);
      for (let i = 0; i < spokeCount; i++) {
        const ang = (i / spokeCount) * Math.PI * 2;
        for (let side = 0; side < 2; side++) {
          const zHub = side === 0 ? 1.55 : -1.55;
          const zRim = side === 0 ? 0.68 : -0.68;
          const p0 = new THREE.Vector3(Math.cos(ang) * 0.9, Math.sin(ang) * 0.9, zHub);
          const p1 = new THREE.Vector3(
            Math.cos(ang) * (WHEEL_RADIUS - 0.92),
            Math.sin(ang) * (WHEEL_RADIUS - 0.92),
            zRim
          );
          strutDiff.subVectors(p1, p0);
          qTmp.setFromUnitVectors(upVec, strutDiff.clone().normalize());
          sTmp.set(1, strutDiff.length(), 1);
          mTmp.compose(p0.clone().addScaledVector(strutDiff, 0.5), qTmp, sTmp);
          spokeInst.setMatrixAt(i * 2 + side, mTmp);
        }
      }
      wheelRotor.add(spokeInst);

      // Luminous architectural rim light nodes (glowing warm gold in Night Mode!)
      rimBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: isDark ? 2.4 : 0.15,
        roughness: 0.2,
      });
      const bulbGeo = new THREE.SphereGeometry(0.14, 8, 6);
      const bulbInst = new THREE.InstancedMesh(bulbGeo, rimBulbMat, 48);
      for (let i = 0; i < 48; i++) {
        const ang = (i / 48) * Math.PI * 2;
        dummy.position.set(Math.cos(ang) * (WHEEL_RADIUS + 0.28), Math.sin(ang) * (WHEEL_RADIUS + 0.28), 0);
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        bulbInst.setMatrixAt(i, dummy.matrix);
      }
      wheelRotor.add(bulbInst);

      // Active-pod golden selection halo mounted at the focal 3-o'clock rim position!
      highlightMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.8,
        roughness: 0.2,
        metalness: 0.5,
      });
      highlightRing = new THREE.Mesh(new THREE.TorusGeometry(1.52, 0.06, 12, 36), highlightMat);
      highlightRing.position.set(WHEEL_RADIUS + 0.92, 0, 0);
      highlightRing.rotation.y = Math.PI / 2;
      eyeGroup.add(highlightRing);

      // Load our Blender-authored `london_eye_capsule.glb` (with procedural 3D glass ovoid safety net
      // so the full 3D London Eye never collapses to 2D even if an individual asset fails to resolve)
      let capsuleAsset: Awaited<ReturnType<typeof loadGlbAsset>> | null = null;
      try {
        capsuleAsset = await loadGlbAsset('london_eye_capsule');
      } catch (err) {
        console.warn(
          '[CampusLine3D:london_eye] Falling back to procedural 3D glass capsules:',
          err instanceof Error ? err.message : String(err)
        );
      }

      const fallbackPodGlassGeo = capsuleAsset ? null : new THREE.SphereGeometry(0.76, 16, 12);
      const fallbackPodRingGeo = capsuleAsset ? null : new THREE.TorusGeometry(0.75, 0.048, 8, 22);
      const fallbackPodFloorGeo = capsuleAsset ? null : new THREE.BoxGeometry(1.38, 0.14, 0.86);
      const fallbackPodGlassMat = capsuleAsset
        ? null
        : new THREE.MeshStandardMaterial({
            color: 0xcbe8ff,
            roughness: 0.08,
            metalness: 0.18,
            transparent: true,
            opacity: 0.56,
            envMapIntensity: 1.5,
          });
      const fallbackPodBenchMat = capsuleAsset
        ? null
        : new THREE.MeshStandardMaterial({ color: 0xb4824c, roughness: 0.55 });

      const buildFallbackCapsule = () => {
        const g = new THREE.Group();
        const shell = new THREE.Mesh(fallbackPodGlassGeo!, fallbackPodGlassMat!);
        shell.scale.set(1.42, 0.96, 0.96);
        g.add(shell);

        const base = new THREE.Mesh(fallbackPodFloorGeo!, darkSteelMat);
        base.position.y = -0.56;
        g.add(base);

        const bench = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.18, 0.34), fallbackPodBenchMat!);
        bench.position.y = -0.34;
        g.add(bench);

        for (const rx of [-0.52, 0, 0.52]) {
          const ring = new THREE.Mesh(fallbackPodRingGeo!, whiteSteelMat);
          ring.rotation.y = Math.PI / 2;
          ring.position.x = rx;
          ring.scale.setScalar(rx === 0 ? 1.0 : 0.84);
          g.add(ring);
        }
        return g;
      };

      const lodCapsuleCount = quality === 'high' ? CAPSULE_COUNT : quality === 'medium' ? 16 : 12;
      const lodRadPerPod = (Math.PI * 2) / lodCapsuleCount;
      capsuleHolders.length = 0;
      for (let i = 0; i < lodCapsuleCount; i++) {
        const ang = i * lodRadPerPod;
        const holder = new THREE.Group();
        holder.position.set(
          Math.cos(ang) * (WHEEL_RADIUS + 0.92),
          Math.sin(ang) * (WHEEL_RADIUS + 0.92),
          0
        );
        if (capsuleAsset) {
          const { root: podModel } = cloneGlbInstance(capsuleAsset, {
            castShadow: quality === 'high' && renderer.shadowMap.enabled && i % 2 === 0,
            receiveShadow: false,
          });
          // Rotate capsule so ovoid viewing axis faces parallel to wheel axis (authentic London Eye cantilever!)
          podModel.rotation.y = Math.PI / 2;
          podModel.scale.setScalar(1.08);
          holder.add(podModel);
        } else {
          const podModel = buildFallbackCapsule();
          podModel.rotation.y = Math.PI / 2;
          podModel.scale.setScalar(1.08);
          holder.add(podModel);
        }
        wheelRotor.add(holder);
        capsuleHolders.push(holder);
      }

      // =====================================================================
      // 3. WESTMINSTER BRIDGE, BIG BEN (ELIZABETH TOWER), & LONDON SKYLINE
      // =====================================================================
      const bridgeGroup = new THREE.Group();
      bridgeGroup.position.set(6, 0, -18);
      rootGroup.add(bridgeGroup);

      const bridgeIronMat = new THREE.MeshStandardMaterial({ color: 0x1d4d3e, roughness: 0.45, metalness: 0.62 });
      const limestoneMat = new THREE.MeshStandardMaterial({ color: 0xd6c7a9, roughness: 0.8 });
      const slateMat = new THREE.MeshStandardMaterial({ color: 0x2c3a47, roughness: 0.65, metalness: 0.2 });

      // Bridge roadway deck spanning river
      const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(92, 0.75, 4.6), bankMat);
      bridgeDeck.position.set(0, 3.6, 0);
      bridgeGroup.add(bridgeDeck);

      const bridgeTrim = new THREE.Mesh(new THREE.BoxGeometry(92, 0.55, 4.9), bridgeIronMat);
      bridgeTrim.position.set(0, 3.9, 0);
      bridgeGroup.add(bridgeTrim);

      // 7 Arched Bridge Piers & Spans
      bridgeLampMat = new THREE.MeshStandardMaterial({
        color: 0xfef3c7,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 3.2 : 0.15,
      });
      for (let i = -3; i <= 3; i++) {
        const bx = i * 12;
        const pier = new THREE.Mesh(new THREE.BoxGeometry(1.7, 3.6, 5.2), limestoneMat);
        pier.position.set(bx, 1.8, 0);
        bridgeGroup.add(pier);

        // Victorian globe streetlamp on each pier
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.2, 6), railMat);
        post.position.set(bx, 5.1, 2.1);
        bridgeGroup.add(post);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), bridgeLampMat);
        globe.position.set(bx, 6.3, 2.1);
        bridgeGroup.add(globe);
      }

      // PALACE OF WESTMINSTER & BIG BEN (ELIZABETH TOWER) on the north bank
      const westminster = new THREE.Group();
      westminster.position.set(-14.0, 0, -46);
      rootGroup.add(westminster);

      // Palace gothic riverside wing
      const palaceMain = new THREE.Mesh(new THREE.BoxGeometry(28, 7.6, 7.5), limestoneMat);
      palaceMain.position.set(-10, 4.2, 0);
      westminster.add(palaceMain);

      const palaceRoof = new THREE.Mesh(new THREE.BoxGeometry(27.2, 1.6, 6.2), slateMat);
      palaceRoof.position.set(-10, 8.6, 0);
      westminster.add(palaceRoof);

      // Gothic turret spires along palace wing
      for (let i = 0; i < 6; i++) {
        const turret = new THREE.Mesh(new THREE.ConeGeometry(0.55, 3.2, 6), slateMat);
        turret.position.set(-22 + i * 4.8, 10.6, 3.2);
        westminster.add(turret);
      }

      // BIG BEN (Elizabeth Tower) rising majestically
      const towerBase = new THREE.Mesh(new THREE.BoxGeometry(4.2, 22.0, 4.2), limestoneMat);
      towerBase.position.set(6.5, 11.0, 0);
      westminster.add(towerBase);

      const clockBox = new THREE.Mesh(new THREE.BoxGeometry(4.55, 4.5, 4.55), limestoneMat);
      clockBox.position.set(6.5, 23.8, 0);
      westminster.add(clockBox);

      // Glowing iconic golden Clock Faces on all 4 sides of Big Ben
      clockFaceMat = new THREE.MeshStandardMaterial({
        color: 0xfff8dc,
        emissive: 0xfde047,
        emissiveIntensity: isDark ? 2.6 : 0.45,
        roughness: 0.25,
      });
      const faceGeo = new THREE.CircleGeometry(1.58, 24);
      const faceConfigs: [number, number, number, number][] = [
        [0, 0, 2.31, 0],
        [0, 0, -2.31, Math.PI],
        [2.31, 0, 0, Math.PI / 2],
        [-2.31, 0, 0, -Math.PI / 2],
      ];
      for (const [fx, fy, fz, ry] of faceConfigs) {
        const face = new THREE.Mesh(faceGeo, clockFaceMat);
        face.position.set(6.5 + fx, 23.8 + fy, fz);
        face.rotation.y = ry;
        westminster.add(face);
      }

      // Big Ben lantern belfry & stepped gothic spire
      const belfry = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 3.4), slateMat);
      belfry.position.set(6.5, 27.3, 0);
      westminster.add(belfry);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(2.4, 8.2, 4), slateMat);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(6.5, 32.6, 0);
      westminster.add(spire);

      // DENSE LONDON CITY SKYLINE (Instanced PBR buildings with emissive night windows!)
      facadeMat = new THREE.MeshStandardMaterial({
        map: getBuildingFacadeTexture(isDark, 2, 4),
        emissive: new THREE.Color(isDark ? 0xffc670 : 0x000000),
        emissiveMap: isDark ? getBuildingFacadeTexture(true, 2, 4) : null,
        emissiveIntensity: isDark ? 0.72 : 0.0,
        roughness: 0.55,
        metalness: 0.25,
      });

      const buildingCount = quality === 'low' ? 36 : 64;
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      const buildingsInst = new THREE.InstancedMesh(bGeo, facadeMat, buildingCount);
      for (let i = 0; i < buildingCount; i++) {
        const row = i % 3;
        const bx = -72 + (i / buildingCount) * 155 + Math.sin(i * 3.7) * 2.5;
        const bz = -48 - row * 16 - (i % 5) * 3.2;
        const bw = 4.2 + ((i * 7) % 5) * 1.1;
        const bd = 4.2 + ((i * 11) % 4) * 1.2;
        const bh = 7 + ((i * 13) % 16) * (row === 2 ? 1.45 : 0.95);
        dummy.position.set(bx, bh * 0.5, bz);
        dummy.scale.set(bw, bh, bd);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        buildingsInst.setMatrixAt(i, dummy.matrix);
      }
      rootGroup.add(buildingsInst);

      // Iconic distant glass landmark spire (The Shard silhouette on eastern skyline)
      const shardMat = new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        roughness: 0.14,
        metalness: 0.85,
        emissive: new THREE.Color(0x0284c7),
        emissiveIntensity: 0.25,
      });
      const shard = new THREE.Mesh(new THREE.ConeGeometry(4.2, 42, 4), shardMat);
      shard.position.set(-46, 21, -78);
      rootGroup.add(shard);

      // =====================================================================
      // 4. MOVING THAMES RIVERBOATS
      // =====================================================================
      boats.length = 0;
      const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.25 });
      const navyHullMat = new THREE.MeshStandardMaterial({ color: 0x0f2b52, roughness: 0.35, metalness: 0.35 });
      boatCabinMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 2.1 : 0.12,
        roughness: 0.2,
      });

      const boatSpecs = [
        { x: -18, z: -9.5, dir: 1, speed: 1.9 },
        { x: 22, z: -26.5, dir: -1, speed: 1.4 },
        { x: 4, z: -13.5, dir: 1, speed: 1.2 },
      ];
      for (let i = 0; i < boatSpecs.length; i++) {
        const sp = boatSpecs[i];
        const bg = new THREE.Group();
        const hull = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.55, 1.15), i % 2 === 0 ? hullMat : navyHullMat);
        hull.position.y = 0.22;
        bg.add(hull);
        const bow = new THREE.Mesh(new THREE.ConeGeometry(0.58, 1.2, 4), i % 2 === 0 ? hullMat : navyHullMat);
        bow.rotation.z = -Math.PI / 2;
        bow.rotation.x = Math.PI / 4;
        bow.position.set(2.45, 0.24, 0);
        bg.add(bow);
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.56, 0.92), boatCabinMat);
        cabin.position.set(-0.2, 0.72, 0);
        bg.add(cabin);

        bg.position.set(sp.x, 0.05, sp.z);
        bg.rotation.y = sp.dir > 0 ? 0 : Math.PI;
        rootGroup.add(bg);
        boats.push({ group: bg, speed: sp.speed, dir: sp.dir, zLane: sp.z, xLimit: 58, bobPhase: i * 2.1 });
      }

      // =====================================================================
      // 5. DRIFTING 3D VOLUMETRIC-STYLE CLOUD CLUSTERS
      // =====================================================================
      clouds.length = 0;
      cloudMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x1e2c4a : 0xf8fbff,
        roughness: 0.95,
        transparent: true,
        opacity: isDark ? 0.42 : 0.88,
      });
      const puffGeo = new THREE.IcosahedronGeometry(1.0, 2);
      const cloudCount = quality === 'low' ? 5 : 9;
      for (let i = 0; i < cloudCount; i++) {
        const cg = new THREE.Group();
        const puffs = 4;
        for (let p = 0; p < puffs; p++) {
          const m = new THREE.Mesh(puffGeo, cloudMat);
          m.position.set((p - 1.5) * 2.6, Math.sin(p * 1.4) * 0.7, (p % 2) * 1.1);
          m.scale.set(2.8 + (p % 2), 1.35, 1.9);
          cg.add(m);
        }
        cg.position.set(-65 + i * 18, 30 + (i % 3) * 5.5, -52 - (i % 4) * 12);
        rootGroup.add(cg);
        clouds.push({ group: cg, speed: 0.65 + (i % 3) * 0.28, xLimit: 88 });
      }

      // =====================================================================
      // 6. NIGHT ARCHITECTURAL WHEEL ACCENT LIGHTS
      // =====================================================================
      nightLightsGroup = new THREE.Group();
      const wheelGlow = new THREE.PointLight(0xfbbf24, 38, 42, 1.4);
      wheelGlow.position.set(WHEEL_CENTER.x + 4, WHEEL_CENTER.y, WHEEL_CENTER.z + 5);
      nightLightsGroup.add(wheelGlow);
      const riverGlow = new THREE.PointLight(0x38bdf8, 22, 36, 1.5);
      riverGlow.position.set(4, 5, -14);
      nightLightsGroup.add(riverGlow);
      nightLightsGroup.visible = isDark;
      rootGroup.add(nightLightsGroup);

      // Initial responsive camera framing (portrait iPhone 14 Pro gets wider FOV so entire wheel + Thames + Big Ben shine!)
      const initPortrait = ctx.width / Math.max(ctx.height, 1) < 0.85;
      camera.fov = initPortrait ? 56 : 46;
      camera.aspect = Math.max(ctx.width, 1) / Math.max(ctx.height, 1);
      camera.updateProjectionMatrix();
      camPos.set(initPortrait ? 19.5 : 15.8, initPortrait ? 14.0 : 12.9, initPortrait ? 31.5 : 18.8);
      camLook.set(initPortrait ? -0.4 : 0.4, initPortrait ? 11.8 : 12.2, initPortrait ? -3.8 : -2.8);
      camera.position.copy(camPos);
      camera.lookAt(camLook);
      applyThemeMaterials(isDark);
    },

    onResize(width: number, height: number, ctx: Scene3DContext) {
      const isPortrait = width / Math.max(height, 1) < 0.85;
      const targetFov = isPortrait ? 56 : 46;
      if (ctx.camera.fov !== targetFov) {
        ctx.camera.fov = targetFov;
        ctx.camera.updateProjectionMatrix();
      }
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      const state = sharedRef.current;

      // 1. Rotate Ferris Wheel smoothly from finger swipe / spring wheelPos (ZERO React re-renders!)
      const activeCount = Math.max(capsuleHolders.length, 1);
      const radStep = (Math.PI * 2) / activeCount;
      const targetAngle = -state.wheelPos * radStep;
      smoothWheelAngle += (targetAngle - smoothWheelAngle) * Math.min(1, dt * 14);
      if (wheelRotor) {
        wheelRotor.rotation.z = smoothWheelAngle;
      }

      // 2. Gravity-level every 3D glass capsule & highlight the active focal capsule at 3-o'clock!
      const activeMod =
        ((Math.round(state.wheelPos) % activeCount) + activeCount) % activeCount;
      for (let i = 0; i < capsuleHolders.length; i++) {
        const h = capsuleHolders[i];
        h.rotation.z = -smoothWheelAngle;
        const isFocal = !state.emptyMode && i === activeMod;
        const targetS = isFocal ? 1.24 + state.zoomProgress * 0.22 : 1.0;
        const nextS = h.scale.x + (targetS - h.scale.x) * Math.min(1, dt * 10);
        h.scale.setScalar(nextS);
      }

      // Update focal selection ring color & subtle pulse
      if (highlightRing && highlightMat) {
        highlightRing.visible = !state.emptyMode && state.eventCount > 0;
        if (state.activeAccentHex) {
          highlightMat.color.set(state.activeAccentHex);
          highlightMat.emissive.set(state.activeAccentHex);
        }
        const pulse = 1.0 + Math.sin(elapsed * 3.2) * 0.04;
        highlightRing.scale.setScalar(pulse);
      }

      // 3. Animate Thames water ripples
      if (waterNormal) {
        waterNormal.offset.x = (elapsed * 0.018) % 1;
        waterNormal.offset.y = (elapsed * 0.011) % 1;
      }

      // 4. Animate riverboats gliding along the Thames
      for (const b of boats) {
        b.group.position.x += b.dir * b.speed * dt;
        b.group.position.y = 0.06 + Math.sin(elapsed * 2.2 + b.bobPhase) * 0.06;
        b.group.rotation.z = Math.sin(elapsed * 1.8 + b.bobPhase) * 0.025;
        if (b.group.position.x > b.xLimit) b.group.position.x = -b.xLimit;
        if (b.group.position.x < -b.xLimit) b.group.position.x = b.xLimit;
      }

      // 5. Drift volumetric clouds lazily across sky
      for (const c of clouds) {
        c.group.position.x += c.speed * dt;
        if (c.group.position.x > c.xLimit) c.group.position.x = -c.xLimit;
      }

      // 6. Cinematic Camera Framing (Responsive Portrait vs Landscape + Empty Front-View Swing!)
      const isPortrait = ctx.width / Math.max(ctx.height, 1) < 0.85;
      const desiredFov = isPortrait ? 56 : 46;
      if (ctx.camera.fov !== desiredFov) {
        ctx.camera.fov = desiredFov;
        ctx.camera.updateProjectionMatrix();
      }
      const targetEmpty = state.emptyMode ? 1 : 0;
      emptyBlend += (targetEmpty - emptyBlend) * Math.min(1, dt * 4.2);

      // Subtle breathing motion + swipe parallax
      const swayX = Math.sin(elapsed * 0.35) * 0.45;
      const swayY = Math.cos(elapsed * 0.28) * 0.28;
      const swipeParallax = Math.sin(state.wheelPos * 0.45) * 0.65;

      // Side / 3-quarter hero view (entire 3D wheel, spokes, 24 capsules, Thames & Big Ben cleanly framed!)
      const heroX = (isPortrait ? 19.5 : 15.8) + swayX - state.zoomProgress * 3.6;
      const heroY = (isPortrait ? 14.0 : 12.9) + swayY + swipeParallax * 0.35;
      const heroZ = (isPortrait ? 31.5 : 18.8) - state.zoomProgress * 5.2;

      const heroLookX = (isPortrait ? -0.4 : 0.4) + state.zoomProgress * 2.2;
      const heroLookY = (isPortrait ? 11.8 : 12.2) + swipeParallax * 0.2;
      const heroLookZ = isPortrait ? -3.8 : -2.8;

      // Iconic Front-Facing Symmetrical View when 0 matching events exist!
      const frontX = WHEEL_CENTER.x + swayX * 0.8;
      const frontY = WHEEL_CENTER.y + 0.6 + swayY * 0.5;
      const frontZ = isPortrait ? 38.0 : 28.5;

      const frontLookX = WHEEL_CENTER.x;
      const frontLookY = WHEEL_CENTER.y - 0.5;
      const frontLookZ = WHEEL_CENTER.z;

      targetCamPos.set(
        THREE.MathUtils.lerp(heroX, frontX, emptyBlend),
        THREE.MathUtils.lerp(heroY, frontY, emptyBlend),
        THREE.MathUtils.lerp(heroZ, frontZ, emptyBlend)
      );
      targetCamLook.set(
        THREE.MathUtils.lerp(heroLookX, frontLookX, emptyBlend),
        THREE.MathUtils.lerp(heroLookY, frontLookY, emptyBlend),
        THREE.MathUtils.lerp(heroLookZ, frontLookZ, emptyBlend)
      );

      camPos.lerp(targetCamPos, Math.min(1, dt * 6.5));
      camLook.lerp(targetCamLook, Math.min(1, dt * 6.5));
      ctx.camera.position.copy(camPos);
      ctx.camera.lookAt(camLook);
    },

    onThemeChange(isDark: boolean, ctx: Scene3DContext) {
      lightRig?.updateTheme(isDark, ctx.renderer);
      applyThemeMaterials(isDark);
    },

    dispose() {
      lightRig?.dispose();
      if (rootGroup) disposeObject3D(rootGroup);
      capsuleHolders.length = 0;
      boats.length = 0;
      clouds.length = 0;
    },
  };
}
