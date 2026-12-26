import * as THREE from 'three';
import {
  applyFresnelRimEnhancement,
  cloneGlbInstance,
  createBloomHaloSprite,
  createCinematicThamesWater,
  createContactShadowMesh,
  createDayNightRig,
  disposeObject3D,
  enhanceLondonEyeCapsuleMaterial,
  ensureUv2,
  getArchitecturalMetalnessTexture,
  getBakedCornerAoTexture,
  getBrushedMetalNormalTexture,
  getBrushedMetalRoughnessTexture,
  getBuildingFacadeTexture,
  getBuildingNormalTexture,
  getConcreteNormalTexture,
  getConcreteRoughnessTexture,
  getPlatformConcreteTexture,
  loadGlbAsset,
  type CinematicThamesWaterHandle,
  type DayNightLightRig,
  type FresnelUniformHandle,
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

const CAPSULE_COUNT = 24;
const WHEEL_RADIUS = 11.4;
const WHEEL_CENTER = new THREE.Vector3(-4.2, 13.0, -2.0);
const WESTMINSTER_POS = new THREE.Vector3(-14.0, 0, -46.0);
const BIG_BEN_WORLD_X = WESTMINSTER_POS.x + 6.5;

export function createLondonEyeController(
  sharedRef: { current: LondonEyeSharedState }
): Scene3DController {
  let lightRig: DayNightLightRig | null = null;
  let rootGroup: THREE.Group | null = null;
  let wheelRotor: THREE.Group | null = null;
  const capsuleHolders: THREE.Group[] = [];
  let highlightRing: THREE.Mesh | null = null;
  let highlightMat: THREE.MeshStandardMaterial | null = null;

  let thamesWater: CinematicThamesWaterHandle | null = null;
  let nightLightsGroup: THREE.Group | null = null;
  let facadeMat: THREE.MeshStandardMaterial | null = null;
  let bankMatRef: THREE.MeshStandardMaterial | null = null;
  let limestoneMatRef: THREE.MeshStandardMaterial | null = null;
  let rimBulbMat: THREE.MeshStandardMaterial | null = null;
  let clockFaceMat: THREE.MeshStandardMaterial | null = null;
  let bridgeLampMat: THREE.MeshStandardMaterial | null = null;
  let boatCabinMat: THREE.MeshStandardMaterial | null = null;
  let cloudMat: THREE.MeshStandardMaterial | null = null;
  let wheelGoldFresnel: FresnelUniformHandle | null = null;
  const capsuleFresnelHandles: FresnelUniformHandle[] = [];
  const capsuleInteriorMats: THREE.MeshStandardMaterial[] = [];
  const nightBloomSprites: { sprite: THREE.Sprite; baseOpacity: number }[] = [];

  const boats: RiverboatEntry[] = [];
  const clouds: CloudEntry[] = [];

  // Smooth camera state (interpolated per frame with zero React re-renders)
  const camPos = new THREE.Vector3(15.8, 12.9, 18.8);
  const camLook = new THREE.Vector3(0.4, 12.2, -2.8);
  const targetCamPos = new THREE.Vector3();
  const targetCamLook = new THREE.Vector3();
  let smoothWheelAngle = 0;
  let emptyBlend = 0;

  const applyThemeMaterials = (isDark: boolean, nightMix?: number) => {
    const m = nightMix ?? (isDark ? 1 : 0);
    if (facadeMat) {
      facadeMat.map = getBuildingFacadeTexture(isDark, 2, 4);
      facadeMat.emissive.setHex(isDark ? 0xffbe55 : 0x000000);
      facadeMat.emissiveMap = isDark ? getBuildingFacadeTexture(true, 2, 4) : null;
      facadeMat.emissiveIntensity = isDark ? 0.96 : 0.0;
      facadeMat.needsUpdate = true;
    }
    if (bankMatRef) {
      bankMatRef.map = getPlatformConcreteTexture(isDark, 14, 4);
      bankMatRef.color.setHex(isDark ? 0x3b4558 : 0xdad1c1);
      bankMatRef.needsUpdate = true;
    }
    if (limestoneMatRef) {
      limestoneMatRef.color.setHex(isDark ? 0x9b8e78 : 0xdfd0b2);
    }
    if (rimBulbMat) {
      rimBulbMat.color.setHex(isDark ? 0xfff3b0 : 0xfef3c7);
      rimBulbMat.emissive.setHex(isDark ? 0xf59e0b : 0xfbbf24);
      rimBulbMat.emissiveIntensity = THREE.MathUtils.lerp(0.25, 2.9, m);
    }
    if (clockFaceMat) {
      clockFaceMat.emissiveIntensity = THREE.MathUtils.lerp(0.45, 2.8, m);
    }
    if (bridgeLampMat) {
      bridgeLampMat.emissiveIntensity = THREE.MathUtils.lerp(0.20, 3.4, m);
    }
    if (boatCabinMat) {
      boatCabinMat.emissiveIntensity = THREE.MathUtils.lerp(0.14, 2.4, m);
    }
    if (cloudMat) {
      cloudMat.color.setHex(isDark ? 0x1a2642 : 0xfffdf8);
      cloudMat.opacity = THREE.MathUtils.lerp(0.88, 0.36, m);
    }
    if (wheelGoldFresnel) {
      wheelGoldFresnel.uFresnelColor.value.setHex(isDark ? 0xffc857 : 0xffe6a3);
      wheelGoldFresnel.uFresnelIntensity.value = THREE.MathUtils.lerp(0.48, 0.92, m);
    }
    for (const h of capsuleFresnelHandles) {
      h.uFresnelColor.value.setHex(isDark ? 0xfcd34d : 0xdff2ff);
      h.uFresnelIntensity.value = THREE.MathUtils.lerp(0.75, 1.15, m);
    }
    for (const im of capsuleInteriorMats) {
      im.emissiveIntensity = THREE.MathUtils.lerp(0.10, 1.05, m);
    }
    for (const bs of nightBloomSprites) {
      bs.sprite.visible = m > 0.06;
      (bs.sprite.material as THREE.SpriteMaterial).opacity = bs.baseOpacity * m;
    }
    if (nightLightsGroup) {
      nightLightsGroup.visible = m > 0.05;
    }
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, quality } = ctx;
      lightRig = createDayNightRig(scene, renderer, isDark, quality !== 'low', 220);

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // Shared PBR Maps
      const metalNormal = getBrushedMetalNormalTexture(4, 2);
      const metalRough = getBrushedMetalRoughnessTexture(4, 2);
      const metalMetalness = getArchitecturalMetalnessTexture(4, 2);
      const cornerAo = getBakedCornerAoTexture();
      const concreteNormal = getConcreteNormalTexture(14, 4);
      const concreteRough = getConcreteRoughnessTexture(14, 4);
      const buildingNormal = getBuildingNormalTexture(2, 4);

      // =====================================================================
      // 1. CINEMATIC THAMES RIVER (PLANAR REFLECTIONS, RIPPLES, CAUSTICS, FRESNEL)
      // =====================================================================
      thamesWater = createCinematicThamesWater({
        width: 280,
        depth: 170,
        y: 0,
        z: -28,
        isDark,
        wheelX: WHEEL_CENTER.x,
        wheelZ: WHEEL_CENTER.z,
        bigBenX: BIG_BEN_WORLD_X,
        bigBenZ: WESTMINSTER_POS.z,
        bridgeZ: -18.0,
      });
      rootGroup.add(thamesWater.mesh);

      // South Bank granite embankment & promenade deck (Normal + Roughness + Baked AO)
      const stoneTex = getPlatformConcreteTexture(isDark, 14, 4);
      const bankMat = new THREE.MeshStandardMaterial({
        map: stoneTex,
        normalMap: concreteNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: concreteRough,
        roughness: 0.9,
        aoMap: cornerAo,
        aoMapIntensity: 0.62,
        color: isDark ? 0x3b4558 : 0xdad1c1,
      });
      bankMatRef = bankMat;
      const southBank = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(110, 2.2, 18)), bankMat);
      southBank.position.set(-4, 0.6, 5.8);
      southBank.receiveShadow = true;
      rootGroup.add(southBank);

      // Granite seawall coping ledge & warm bronze-iron riverside railings
      const railMat = new THREE.MeshStandardMaterial({
        color: 0x262e3d,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.4, 0.4),
        roughness: 0.36,
        metalness: 0.82,
      });
      const railBar = new THREE.Mesh(new THREE.BoxGeometry(108, 0.14, 0.14), railMat);
      railBar.position.set(-4, 2.35, -3.0);
      rootGroup.add(railBar);

      // Instanced leafy London plane trees along the South Bank promenade + soft contact shadows
      const treePositions = [-22, -16, -11, 5.5, 11.5, 17.5, 24];
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.8, 8);
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b382a, roughness: 0.9 });
      const foliageGeo = new THREE.DodecahedronGeometry(1.55, 1);
      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x2d5a36, roughness: 0.84 });
      const trunksInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treePositions.length);
      const leavesInst = new THREE.InstancedMesh(foliageGeo, foliageMat, treePositions.length * 2);
      const dummy = new THREE.Object3D();
      treePositions.forEach((tx, idx) => {
        const tz = 2.8 + (idx % 2) * 1.4;
        dummy.position.set(tx, 3.0, tz);
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, idx * 0.7, 0);
        dummy.updateMatrix();
        trunksInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(tx, 4.7, tz);
        dummy.scale.set(1.15, 0.92, 1.05);
        dummy.updateMatrix();
        leavesInst.setMatrixAt(idx * 2, dummy.matrix);

        dummy.position.set(tx + 0.55, 5.5, tz - 0.3);
        dummy.scale.set(0.85, 0.75, 0.85);
        dummy.updateMatrix();
        leavesInst.setMatrixAt(idx * 2 + 1, dummy.matrix);

        // Grounded soft contact shadow on granite promenade under each riverside tree
        const tShadow = createContactShadowMesh(3.4, 3.4, 0.42);
        tShadow.position.set(tx, 1.72, tz);
        rootGroup!.add(tShadow);
      });
      rootGroup.add(trunksInst, leavesInst);

      // =====================================================================
      // 2. CHAMPAGNE-GOLD 3D LONDON EYE STRUCTURE (A-FRAME, BOLTED HUB, TRUSS RIM, SPOKES, 24 GLB CAPSULES)
      // =====================================================================
      const eyeGroup = new THREE.Group();
      eyeGroup.position.copy(WHEEL_CENTER);
      rootGroup.add(eyeGroup);

      // Signature Champagne-Gold Brushed Architectural Steel (NOT cold silver!)
      const champagneGoldMat = new THREE.MeshStandardMaterial({
        color: 0xf2d7a0,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: metalRough,
        roughness: 0.28,
        metalnessMap: metalMetalness,
        metalness: 0.88,
        aoMap: cornerAo,
        aoMapIntensity: 0.45,
        envMapIntensity: 1.6,
      });
      wheelGoldFresnel = applyFresnelRimEnhancement(champagneGoldMat, {
        color: isDark ? 0xffc857 : 0xffe6a3,
        intensity: isDark ? 0.92 : 0.48,
        power: 2.5,
        cacheKey: 'cl_fresnel_wheel_gold',
      });

      const bronzeJointMat = new THREE.MeshStandardMaterial({
        color: 0x3b3532,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.5, 0.5),
        roughness: 0.34,
        metalness: 0.88,
        envMapIntensity: 1.35,
      });

      const boltBrassMat = new THREE.MeshStandardMaterial({
        color: 0xdca542,
        roughness: 0.22,
        metalness: 0.94,
        envMapIntensity: 1.55,
      });

      const cableMat = new THREE.MeshStandardMaterial({
        color: 0xf6e2b8,
        roughness: 0.24,
        metalness: 0.86,
        envMapIntensity: 1.5,
      });

      // Iconic Cantilevered Twin A-Frame Legs angled down to South Bank caisson piers
      const legOffsets = [-3.6, 3.6];
      const footZ = 8.4;
      const footY = -WHEEL_CENTER.y + 1.4;
      for (const lx of legOffsets) {
        const start = new THREE.Vector3(lx * 0.14, 0, 1.15);
        const end = new THREE.Vector3(lx, footY, footZ);
        const diff = new THREE.Vector3().subVectors(end, start);
        const leg = new THREE.Mesh(
          ensureUv2(new THREE.CylinderGeometry(0.42, 0.62, diff.length(), 16)),
          champagneGoldMat
        );
        leg.position.copy(start).addScaledVector(diff, 0.5);
        leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.clone().normalize());
        leg.castShadow = true;
        eyeGroup.add(leg);

        // Structural bolted steel collar joints along A-frame legs
        for (const frac of [0.16, 0.84]) {
          const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.36, 16), bronzeJointMat);
          collar.position.copy(start).addScaledVector(diff, frac);
          collar.quaternion.copy(leg.quaternion);
          eyeGroup.add(collar);
        }

        // Concrete riverside caisson pier base + soft Gaussian contact shadow
        const pier = new THREE.Mesh(ensureUv2(new THREE.CylinderGeometry(1.18, 1.38, 2.2, 16)), bankMat);
        pier.position.set(lx, footY - 0.5, footZ);
        eyeGroup.add(pier);

        const pierShadow = createContactShadowMesh(4.2, 4.2, 0.56);
        pierShadow.position.set(lx, footY + 0.34, footZ);
        eyeGroup.add(pierShadow);

        // Diagonal tension backstay steel cables anchoring the hub behind the A-frame
        const anchor = new THREE.Vector3(lx * 1.45, footY + 0.2, footZ + 5.8);
        const cDiff = new THREE.Vector3().subVectors(anchor, start);
        const backstay = new THREE.Mesh(
          new THREE.CylinderGeometry(0.085, 0.085, cDiff.length(), 8),
          bronzeJointMat
        );
        backstay.position.copy(start).addScaledVector(cDiff, 0.5);
        backstay.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cDiff.clone().normalize());
        eyeGroup.add(backstay);
      }

      // Cross-beam tying the A-frame legs together
      const aBrace = new THREE.Mesh(
        ensureUv2(new THREE.CylinderGeometry(0.28, 0.28, 4.6, 14)),
        champagneGoldMat
      );
      aBrace.rotation.z = Math.PI / 2;
      aBrace.position.set(0, -6.2, 5.2);
      eyeGroup.add(aBrace);

      // Massive central horizontal spindle, bolted mechanical hub & golden accent flanges
      const spindle = new THREE.Mesh(
        ensureUv2(new THREE.CylinderGeometry(1.06, 1.06, 4.4, 24)),
        champagneGoldMat
      );
      spindle.rotation.x = Math.PI / 2;
      spindle.position.set(0, 0, 0.6);
      eyeGroup.add(spindle);

      const hubCap = new THREE.Mesh(new THREE.CylinderGeometry(1.42, 1.42, 0.58, 24), bronzeJointMat);
      hubCap.rotation.x = Math.PI / 2;
      hubCap.position.set(0, 0, -0.4);
      eyeGroup.add(hubCap);

      // 12 structural hub flange bolts (instanced in 1 draw call!)
      const boltInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.075, 0.075, 0.72, 8), boltBrassMat, 12);
      for (let b = 0; b < 12; b++) {
        const ang = (b / 12) * Math.PI * 2;
        dummy.position.set(Math.cos(ang) * 1.22, Math.sin(ang) * 1.22, -0.4);
        dummy.rotation.set(Math.PI / 2, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        boltInst.setMatrixAt(b, dummy.matrix);
      }
      eyeGroup.add(boltInst);

      // Rotating Wheel Assembly
      wheelRotor = new THREE.Group();
      eyeGroup.add(wheelRotor);

      // 3-chord triangulated tubular champagne-gold rim (Outer rim + Front & Rear inner chords)
      const outerRim = new THREE.Mesh(
        ensureUv2(new THREE.TorusGeometry(WHEEL_RADIUS, 0.25, 14, 96)),
        champagneGoldMat
      );
      outerRim.castShadow = true;
      wheelRotor.add(outerRim);

      const innerFrontRim = new THREE.Mesh(
        ensureUv2(new THREE.TorusGeometry(WHEEL_RADIUS - 0.92, 0.165, 12, 84)),
        champagneGoldMat
      );
      innerFrontRim.position.z = 0.68;
      wheelRotor.add(innerFrontRim);

      const innerRearRim = new THREE.Mesh(
        ensureUv2(new THREE.TorusGeometry(WHEEL_RADIUS - 0.92, 0.165, 12, 84)),
        champagneGoldMat
      );
      innerRearRim.position.z = -0.68;
      wheelRotor.add(innerRearRim);

      // Instanced diagonal steel truss struts linking outer rim to front & rear chords (144 struts in 1 draw call!)
      const trussSteps = 72;
      const strutGeo = new THREE.CylinderGeometry(0.056, 0.056, 1.0, 6);
      const strutInst = new THREE.InstancedMesh(strutGeo, champagneGoldMat, trussSteps * 2);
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
          mTmp.compose(pOuter.clone().addScaledVector(strutDiff, 0.5), qTmp, sTmp);
          strutInst.setMatrixAt(i * 2 + side, mTmp);
        }
      }
      wheelRotor.add(strutInst);

      // 64 Tensioned Radial Champagne-Gold Spoke Cables fanned from front/rear spindle hubs to rim (1 draw call!)
      const spokeCount = 32;
      const spokeGeo = new THREE.CylinderGeometry(0.029, 0.029, 1.0, 6);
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

      // Luminous architectural golden rim light nodes + selective golden bloom halos
      rimBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfff3b0,
        emissive: 0xf59e0b,
        emissiveIntensity: isDark ? 2.9 : 0.25,
        roughness: 0.18,
      });
      const bulbGeo = new THREE.SphereGeometry(0.15, 8, 6);
      const bulbInst = new THREE.InstancedMesh(bulbGeo, rimBulbMat, 48);
      nightBloomSprites.length = 0;
      for (let i = 0; i < 48; i++) {
        const ang = (i / 48) * Math.PI * 2;
        const bx = Math.cos(ang) * (WHEEL_RADIUS + 0.28);
        const by = Math.sin(ang) * (WHEEL_RADIUS + 0.28);
        dummy.position.set(bx, by, 0);
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        bulbInst.setMatrixAt(i, dummy.matrix);

        // Selective golden bloom halos on every 4th rim node (12 soft sprites -> zero FBO cost!)
        if (i % 4 === 0) {
          const halo = createBloomHaloSprite({ color: 0xffc44d, scale: 2.35, opacity: isDark ? 0.52 : 0.0 });
          halo.position.set(bx, by, 0.25);
          halo.visible = isDark;
          wheelRotor.add(halo);
          nightBloomSprites.push({ sprite: halo, baseOpacity: 0.52 });
        }
      }
      wheelRotor.add(bulbInst);

      // Active-pod golden selection halo mounted at the focal 3-o'clock rim position!
      highlightMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xfbbf24,
        emissiveIntensity: 2.0,
        roughness: 0.2,
        metalness: 0.55,
      });
      highlightRing = new THREE.Mesh(new THREE.TorusGeometry(1.56, 0.065, 12, 36), highlightMat);
      highlightRing.position.set(WHEEL_RADIUS + 0.92, 0, 0);
      highlightRing.rotation.y = Math.PI / 2;
      eyeGroup.add(highlightRing);

      // Load our Blender-authored `london_eye_capsule.glb` with shared Fresnel glass & champagne-gold materials!
      const capsuleAsset = await loadGlbAsset('london_eye_capsule');
      capsuleFresnelHandles.length = 0;
      capsuleInteriorMats.length = 0;

      // Enhance materials ONCE on a shared template clone so all 24 capsules reuse the same compiled GPU shaders
      const { root: enhancedCapsuleTemplate } = cloneGlbInstance(capsuleAsset, {
        cloneMaterials: true,
        onMaterial: (mat, meshName) =>
          enhanceLondonEyeCapsuleMaterial(
            mat,
            meshName,
            isDark,
            capsuleFresnelHandles,
            capsuleInteriorMats
          ),
      });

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
        const podModel = enhancedCapsuleTemplate.clone(true);
        podModel.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.castShadow = quality === 'high' && renderer.shadowMap.enabled && i % 2 === 0;
            mesh.receiveShadow = false;
          }
        });
        // Rotate capsule so ovoid viewing axis faces parallel to wheel axis (authentic London Eye cantilever!)
        podModel.rotation.y = Math.PI / 2;
        podModel.scale.setScalar(1.08);
        holder.add(podModel);

        // Mechanical mounting knuckle collar joining capsule cleanly to outer wheel rim
        const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.28, 0.42), bronzeJointMat);
        knuckle.position.set(-0.78, 0, 0);
        holder.add(knuckle);

        wheelRotor.add(holder);
        capsuleHolders.push(holder);
      }

      // =====================================================================
      // 3. WESTMINSTER BRIDGE, BIG BEN (ELIZABETH TOWER), & GOLDEN LONDON SKYLINE
      // =====================================================================
      const bridgeGroup = new THREE.Group();
      bridgeGroup.position.set(6, 0, -18);
      rootGroup.add(bridgeGroup);

      const bridgeIronMat = new THREE.MeshStandardMaterial({
        color: 0x1e4d3e,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.4, 0.4),
        roughness: 0.44,
        metalness: 0.65,
      });
      const limestoneMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x9b8e78 : 0xdfd0b2,
        normalMap: buildingNormal,
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughness: 0.82,
        aoMap: cornerAo,
        aoMapIntensity: 0.52,
      });
      limestoneMatRef = limestoneMat;
      const slateMat = new THREE.MeshStandardMaterial({ color: 0x263445, roughness: 0.62, metalness: 0.24 });

      const bridgeDeck = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(92, 0.75, 4.6)), bankMat);
      bridgeDeck.position.set(0, 3.6, 0);
      bridgeGroup.add(bridgeDeck);

      const bridgeTrim = new THREE.Mesh(new THREE.BoxGeometry(92, 0.55, 4.9), bridgeIronMat);
      bridgeTrim.position.set(0, 3.9, 0);
      bridgeGroup.add(bridgeTrim);

      // 7 Arched Bridge Piers & Victorian Golden Globe Streetlamps + Bloom Halos
      bridgeLampMat = new THREE.MeshStandardMaterial({
        color: 0xfff3c4,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 3.4 : 0.2,
      });
      for (let i = -3; i <= 3; i++) {
        const bx = i * 12;
        const pier = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(1.7, 3.6, 5.2)), limestoneMat);
        pier.position.set(bx, 1.8, 0);
        bridgeGroup.add(pier);

        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 2.2, 6), railMat);
        post.position.set(bx, 5.1, 2.1);
        bridgeGroup.add(post);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), bridgeLampMat);
        globe.position.set(bx, 6.3, 2.1);
        bridgeGroup.add(globe);

        const lampHalo = createBloomHaloSprite({ color: 0xffc64d, scale: 2.8, opacity: isDark ? 0.58 : 0.0 });
        lampHalo.position.set(bx, 6.3, 2.1);
        lampHalo.visible = isDark;
        bridgeGroup.add(lampHalo);
        nightBloomSprites.push({ sprite: lampHalo, baseOpacity: 0.58 });
      }

      // PALACE OF WESTMINSTER & BIG BEN (ELIZABETH TOWER) framed cleanly across the Thames!
      const westminster = new THREE.Group();
      westminster.position.copy(WESTMINSTER_POS);
      rootGroup.add(westminster);

      const palaceMain = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(28, 7.6, 7.5)), limestoneMat);
      palaceMain.position.set(-10, 4.2, 0);
      westminster.add(palaceMain);

      const palaceRoof = new THREE.Mesh(new THREE.BoxGeometry(27.2, 1.6, 6.2), slateMat);
      palaceRoof.position.set(-10, 8.6, 0);
      westminster.add(palaceRoof);

      for (let i = 0; i < 6; i++) {
        const turret = new THREE.Mesh(new THREE.ConeGeometry(0.55, 3.2, 6), slateMat);
        turret.position.set(-22 + i * 4.8, 10.6, 3.2);
        westminster.add(turret);
      }

      // BIG BEN (Elizabeth Tower) rising majestically
      const towerBase = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(4.2, 22.0, 4.2)), limestoneMat);
      towerBase.position.set(6.5, 11.0, 0);
      westminster.add(towerBase);

      const clockBox = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(4.55, 4.5, 4.55)), limestoneMat);
      clockBox.position.set(6.5, 23.8, 0);
      westminster.add(clockBox);

      // Glowing iconic golden Clock Faces + Warm Golden Halo
      clockFaceMat = new THREE.MeshStandardMaterial({
        color: 0xfff8dc,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 2.8 : 0.45,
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

      const clockHalo = createBloomHaloSprite({ color: 0xffd166, scale: 8.5, opacity: isDark ? 0.56 : 0.0 });
      clockHalo.position.set(6.5, 23.8, 2.8);
      clockHalo.visible = isDark;
      westminster.add(clockHalo);
      nightBloomSprites.push({ sprite: clockHalo, baseOpacity: 0.56 });

      const belfry = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.6, 3.4), slateMat);
      belfry.position.set(6.5, 27.3, 0);
      westminster.add(belfry);

      const spire = new THREE.Mesh(new THREE.ConeGeometry(2.4, 8.2, 4), slateMat);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(6.5, 32.6, 0);
      westminster.add(spire);

      // DENSE LONDON CITY SKYLINE (Instanced PBR normal-mapped buildings with warm golden night windows!)
      facadeMat = new THREE.MeshStandardMaterial({
        map: getBuildingFacadeTexture(isDark, 2, 4),
        normalMap: buildingNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        emissive: new THREE.Color(isDark ? 0xffbe55 : 0x000000),
        emissiveMap: isDark ? getBuildingFacadeTexture(true, 2, 4) : null,
        emissiveIntensity: isDark ? 0.96 : 0.0,
        roughness: 0.52,
        metalness: 0.28,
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
        emissive: new THREE.Color(0x0ea5e9),
        emissiveIntensity: 0.32,
      });
      const shard = new THREE.Mesh(new THREE.ConeGeometry(4.2, 42, 4), shardMat);
      shard.position.set(-46, 21, -78);
      rootGroup.add(shard);

      // =====================================================================
      // 4. MOVING THAMES RIVERBOATS
      // =====================================================================
      boats.length = 0;
      const hullMat = new THREE.MeshStandardMaterial({ color: 0xf8f4ec, roughness: 0.35, metalness: 0.25 });
      const navyHullMat = new THREE.MeshStandardMaterial({ color: 0x0f2b52, roughness: 0.35, metalness: 0.35 });
      boatCabinMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xfbbf24,
        emissiveIntensity: isDark ? 2.4 : 0.14,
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
        color: isDark ? 0x1a2642 : 0xfffdf8,
        roughness: 0.95,
        transparent: true,
        opacity: isDark ? 0.36 : 0.88,
      });
      const puffGeo = new THREE.IcosahedronGeometry(1.0, 2);
      const cloudCount = quality === 'low' ? 5 : 9;
      for (let i = 0; i < cloudCount; i++) {
        const cg = new THREE.Group();
        for (let p = 0; p < 4; p++) {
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
      // 6. WARM GOLDEN NIGHT ARCHITECTURAL WHEEL ACCENT LIGHTS
      // =====================================================================
      nightLightsGroup = new THREE.Group();
      const wheelGlow = new THREE.PointLight(0xffb830, 56, 52, 1.25);
      wheelGlow.position.set(WHEEL_CENTER.x + 6.5, WHEEL_CENTER.y + 1.5, WHEEL_CENTER.z + 7.5);
      nightLightsGroup.add(wheelGlow);
      const hubGlow = new THREE.PointLight(0xffd275, 34, 34, 1.35);
      hubGlow.position.set(WHEEL_CENTER.x - 1.5, WHEEL_CENTER.y + 3.0, WHEEL_CENTER.z + 6.0);
      nightLightsGroup.add(hubGlow);
      const riverGlow = new THREE.PointLight(0xf59e0b, 26, 40, 1.45);
      riverGlow.position.set(3, 5, -14);
      nightLightsGroup.add(riverGlow);
      nightLightsGroup.visible = isDark;
      rootGroup.add(nightLightsGroup);

      // Initial responsive camera framing (portrait iPhone 14 Pro gets 56 deg FOV so entire wheel + Thames + Big Ben shine!)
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

      // Advance smooth Day <-> Night atmospheric interpolation
      const nightMix = lightRig ? lightRig.tick(dt, ctx.renderer) : ctx.isDark ? 1 : 0;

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

      if (highlightRing && highlightMat) {
        highlightRing.visible = !state.emptyMode && state.eventCount > 0;
        if (state.activeAccentHex) {
          highlightMat.color.set(state.activeAccentHex);
          highlightMat.emissive.set(state.activeAccentHex);
        }
        const pulse = 1.0 + Math.sin(elapsed * 3.2) * 0.04;
        highlightRing.scale.setScalar(pulse);
      }

      // 3. Animate Cinematic Thames Water ripples, planar reflections & caustics
      thamesWater?.update(elapsed, nightMix, WHEEL_CENTER.x, WHEEL_CENTER.z);

      // Smoothly modulate selective golden bloom halos with subtle architectural shimmer
      for (let i = 0; i < nightBloomSprites.length; i++) {
        const bs = nightBloomSprites[i];
        const flicker = 0.92 + Math.sin(elapsed * 2.1 + i * 0.85) * 0.08;
        bs.sprite.visible = nightMix > 0.06;
        (bs.sprite.material as THREE.SpriteMaterial).opacity = bs.baseOpacity * nightMix * flicker;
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

      const swayX = Math.sin(elapsed * 0.35) * 0.45;
      const swayY = Math.cos(elapsed * 0.28) * 0.28;
      const swipeParallax = Math.sin(state.wheelPos * 0.45) * 0.65;

      const heroX = (isPortrait ? 19.5 : 15.8) + swayX - state.zoomProgress * 3.6;
      const heroY = (isPortrait ? 14.0 : 12.9) + swayY + swipeParallax * 0.35;
      const heroZ = (isPortrait ? 31.5 : 18.8) - state.zoomProgress * 5.2;

      const heroLookX = (isPortrait ? -0.4 : 0.4) + state.zoomProgress * 2.2;
      const heroLookY = (isPortrait ? 11.8 : 12.2) + swipeParallax * 0.2;
      const heroLookZ = isPortrait ? -3.8 : -2.8;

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
      capsuleFresnelHandles.length = 0;
      capsuleInteriorMats.length = 0;
      nightBloomSprites.length = 0;
      boats.length = 0;
      clouds.length = 0;
    },
  };
}
