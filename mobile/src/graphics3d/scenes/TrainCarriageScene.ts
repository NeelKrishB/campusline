import * as THREE from 'three';
import {
  applyFresnelRimEnhancement,
  attachPrecomputedEnvironment,
  cloneGlbInstance,
  createBloomHaloSprite,
  createContactShadowMesh,
  disposeObject3D,
  enhanceGlbCharacterMaterial,
  ensureUv2,
  getBakedCornerAoTexture,
  getBrushedMetalNormalTexture,
  getBrushedMetalRoughnessTexture,
  getBuildingFacadeTexture,
  getBuildingNormalTexture,
  getGlassRoughnessTexture,
  getHeritageCarpetTexture,
  getSakuraPetalTexture,
  getVelvetNormalTexture,
  getWalnutWoodTexture,
  getWoodNormalTexture,
  loadGlbAsset,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

export type ForumLightingMode = 'public' | 'private_visible' | 'private_hidden';

export interface TrainCarriageSharedState {
  /** Increment ONLY on confirmed sent message -> launches 900ms origami aeroplane out the window! */
  planeLaunchKey: number;
  /** Interior ambient accent mood: public=warm amber, private_visible=teal, private_hidden=violet */
  forumVisibility?: ForumLightingMode;
}

const ROUTE_LENGTH = 1600; // Full 5-minute continuous round trip (Fuji -> Rice -> Town -> Station -> City -> Terminus -> Tunnel -> Fuji)
const ROUND_TRIP_SECONDS = 300;
const PLANE_DURATION = 0.92; // ~900ms crisp Bezier flight through nearest panoramic window!

const VIS_COLORS: Record<ForumLightingMode, number> = {
  public: 0xffc857, // Warm golden amber
  private_visible: 0x38bdf8, // Refined ocean teal
  private_hidden: 0xa78bfa, // Atmospheric midnight violet
};

/**
 * Luxury Vintage Express Train Carriage & Persistent Preloaded Continuous Mount Fuji World (Part 16):
 * - Interior: Mahogany wainscoting, vaulted arched ceiling, overhead brass luggage racks with leather suitcases,
 *   glowing tulip-glass lamps, gently swaying leather straps, tufted velvet seats, patterned heritage carpet,
 *   framed route map, wooden windowsills with stray sakura petals, and lively animated seated commuters (`passenger.glb`).
 * - Persistent Continuous Scenic World (ZERO repeated decoding/rebuilding, origin-rebased pooled motion):
 *   1. Mount Fuji (ridged volcanic cone, snow cap, lenticular cloud, forested foothills, reflective lake & 3-shade sakura trees + falling petals)
 *   2. Reflective Terraced Rice Fields
 *   3. Traditional Lantern Town (tiled roofs, warm lanterns, power poles)
 *   4. Wayside Country Station
 *   5. Illuminated Metropolis Skyline
 *   6. Grand Terminus Canopy + Stone Mountain Tunnel masking seamless return to Mount Fuji (dims exterior light, brings tulip lamps forward!).
 * - 900ms Origami Paper Plane: creases, banks along cubic Bezier curve through nearest window with glowing trail.
 */
export function createTrainCarriageController(
  sharedRef: { current: TrainCarriageSharedState }
): Scene3DController {
  let rootGroup: THREE.Group | null = null;
  let envHandle: { dispose: () => void } | null = null;
  let worldParallaxFar: THREE.Group | null = null;
  let worldRouteMid: THREE.Group | null = null;
  let tunnelShell: THREE.Mesh | null = null;
  let sakuraPetals: THREE.Points | null = null;
  let planeGroup: THREE.Group | null = null;
  let planeWingL: THREE.Mesh | null = null;
  let planeWingR: THREE.Mesh | null = null;
  let planeTrail: THREE.Sprite | null = null;
  let interiorLight: THREE.PointLight | null = null;
  let accentFillLight: THREE.PointLight | null = null;
  let sunThroughWindow: THREE.DirectionalLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let cityFacadeMat: THREE.MeshStandardMaterial | null = null;
  let skyBgMat: THREE.MeshBasicMaterial | null = null;
  let lakeMat: THREE.MeshStandardMaterial | null = null;
  let tulipBulbMat: THREE.MeshStandardMaterial | null = null;
  const tulipHalos: THREE.Sprite[] = [];
  const grabHandles: THREE.Group[] = [];
  const seatMixers: THREE.AnimationMixer[] = [];
  const seatedRoots: THREE.Object3D[] = [];

  let lastLaunchKey = 0;
  let planeTime = -1;
  let lastVisMode: ForumLightingMode = 'public';
  let journeyDist = 45; // Start right alongside Mount Fuji & Sakura Lake for instant awe!

  const applyTheme = (isDark: boolean, renderer: THREE.WebGLRenderer, scene: THREE.Scene) => {
    scene.background = new THREE.Color(isDark ? 0x070d22 : 0x62b4eb);
    renderer.toneMappingExposure = isDark ? 1.14 : 1.02;
    if (skyBgMat) skyBgMat.color.setHex(isDark ? 0x0a1330 : 0x76c2f2);
    if (lakeMat) lakeMat.color.setHex(isDark ? 0x102046 : 0x2a76a8);
    if (cityFacadeMat) {
      cityFacadeMat.map = getBuildingFacadeTexture(isDark, 2, 3);
      cityFacadeMat.emissive.setHex(isDark ? 0xffbe55 : 0x000000);
      cityFacadeMat.emissiveMap = isDark ? getBuildingFacadeTexture(true, 2, 3) : null;
      cityFacadeMat.emissiveIntensity = isDark ? 1.05 : 0.0;
      cityFacadeMat.needsUpdate = true;
    }
    if (hemiLight) {
      hemiLight.color.setHex(isDark ? 0x456099 : 0xfff3de);
      hemiLight.groundColor.setHex(isDark ? 0x2b1b10 : 0x3b2a1c);
      hemiLight.intensity = isDark ? 0.92 : 1.24;
    }
    envHandle?.dispose();
    envHandle = attachPrecomputedEnvironment(scene, renderer, isDark ? 'night' : 'morning');
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark, profileConfig } = ctx;
      scene.background = new THREE.Color(isDark ? 0x070d22 : 0x62b4eb);
      renderer.toneMappingExposure = isDark ? 1.14 : 1.02;
      envHandle = attachPrecomputedEnvironment(scene, renderer, isDark ? 'night' : 'morning');

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      // Lighting (dynamically shifts inside mountain tunnels & by forum visibility!)
      hemiLight = new THREE.HemisphereLight(
        isDark ? 0x456099 : 0xfff3de,
        isDark ? 0x2b1b10 : 0x3b2a1c,
        isDark ? 0.92 : 1.24
      );
      scene.add(hemiLight);

      interiorLight = new THREE.PointLight(0xffcf70, isDark ? 15.0 : 9.5, 16, 1.35);
      interiorLight.position.set(0, 2.48, -1.8);
      scene.add(interiorLight);

      accentFillLight = new THREE.PointLight(VIS_COLORS.public, 5.5, 12, 1.5);
      accentFillLight.position.set(0, 2.15, -5.2);
      scene.add(accentFillLight);

      sunThroughWindow = new THREE.DirectionalLight(isDark ? 0x99b8ff : 0xfff2d4, isDark ? 0.85 : 1.95);
      sunThroughWindow.position.set(-10, 5.5, -2);
      scene.add(sunThroughWindow);

      // Shared PBR Materials
      const woodNormal = getWoodNormalTexture(2, 1);
      const metalNormal = getBrushedMetalNormalTexture(2, 2);
      const metalRough = getBrushedMetalRoughnessTexture(2, 2);
      const velvetNormal = getVelvetNormalTexture(3, 3);
      const cornerAo = getBakedCornerAoTexture();

      const mahoganyMat = new THREE.MeshStandardMaterial({
        map: getWalnutWoodTexture(2, 1),
        normalMap: woodNormal,
        normalScale: new THREE.Vector2(0.7, 0.7),
        aoMap: cornerAo,
        aoMapIntensity: 0.56,
        color: 0x6b3a24,
        roughness: 0.36,
        metalness: 0.08,
      });
      const creamVaultMat = new THREE.MeshStandardMaterial({
        color: 0xf1e8d6,
        aoMap: cornerAo,
        aoMapIntensity: 0.45,
        roughness: 0.58,
      });
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0x1a2232,
        aoMap: cornerAo,
        aoMapIntensity: 0.55,
        roughness: 0.72,
      });
      const carpetMat = new THREE.MeshStandardMaterial({
        map: getHeritageCarpetTexture(2, 10),
        aoMap: cornerAo,
        aoMapIntensity: 0.42,
        roughness: 0.90,
      });
      // Tufted buttoned plush velvet seat upholstery
      const velvetSeatMat = new THREE.MeshStandardMaterial({
        color: 0x1b3a5c,
        normalMap: velvetNormal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        aoMap: cornerAo,
        aoMapIntensity: 0.55,
        roughness: 0.90,
      });
      const headrestMat = new THREE.MeshStandardMaterial({ color: 0xf6efe0, roughness: 0.78 });
      const brassMat = new THREE.MeshStandardMaterial({
        color: 0xe2ad42,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.32, 0.32),
        roughnessMap: metalRough,
        roughness: 0.22,
        metalness: 0.95,
        envMapIntensity: 1.65,
      });
      const chromeMat = new THREE.MeshStandardMaterial({
        color: 0xe6e0d2,
        normalMap: metalNormal,
        roughness: 0.18,
        metalness: 0.94,
        envMapIntensity: 1.55,
      });
      const leatherMat = new THREE.MeshStandardMaterial({ color: 0x6e351a, roughness: 0.58 });
      const glassMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0xffe4b5 : 0xcbe8fa,
        roughnessMap: getGlassRoughnessTexture(),
        roughness: 0.06,
        metalness: 0.18,
        transparent: true,
        opacity: 0.20,
        envMapIntensity: 1.65,
      });
      applyFresnelRimEnhancement(glassMat, {
        color: isDark ? 0xfcd34d : 0xdff2ff,
        intensity: 0.72,
        power: 2.5,
        cacheKey: 'cl_fresnel_carriage_glass',
      });

      tulipBulbMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xffc857,
        emissiveIntensity: isDark ? 2.9 : 1.25,
      });

      // =====================================================================
      // 1. LUXURY ONE-POINT PERSPECTIVE CARRIAGE INTERIOR
      // =====================================================================
      const floor = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(3.25, 0.12, 13.0)), floorMat);
      floor.position.set(0, 0, -2.5);
      rootGroup.add(floor);

      const runner = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(1.02, 0.02, 12.6)), carpetMat);
      runner.position.set(0, 0.07, -2.5);
      rootGroup.add(runner);

      // Vaulted Arched Ceiling with Ribbed Mahogany Arch Mouldings!
      const archedCeiling = new THREE.Mesh(
        new THREE.CylinderGeometry(1.68, 1.68, 13.0, 20, 1, true, 0, Math.PI),
        creamVaultMat
      );
      archedCeiling.rotation.z = Math.PI / 2;
      archedCeiling.rotation.y = Math.PI / 2;
      archedCeiling.scale.set(1, 0.42, 1);
      archedCeiling.position.set(0, 2.54, -2.5);
      archedCeiling.material.side = THREE.BackSide;
      rootGroup.add(archedCeiling);

      for (const rz of [0.8, -1.6, -4.0, -6.4]) {
        const rib = new THREE.Mesh(new THREE.TorusGeometry(1.56, 0.04, 8, 24, Math.PI), mahoganyMat);
        rib.scale.set(1, 0.42, 1);
        rib.position.set(0, 2.52, rz);
        rootGroup.add(rib);
      }

      // Far Vestibule Door + Framed Scenic Route Map above Door
      const farWallL = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(1.08, 2.85, 0.16)), mahoganyMat);
      farWallL.position.set(-1.06, 1.42, -8.5);
      const farWallR = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(1.08, 2.85, 0.16)), mahoganyMat);
      farWallR.position.set(1.06, 1.42, -8.5);
      const farDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.08, 2.25, 0.12), brassMat);
      farDoorFrame.position.set(0, 1.18, -8.52);
      const farDoorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.65, 0.14), glassMat);
      farDoorGlass.position.set(0, 1.42, -8.52);
      const mapFrame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.36, 0.06), brassMat);
      mapFrame.position.set(0, 2.48, -8.38);
      const mapScreen = new THREE.Mesh(
        new THREE.BoxGeometry(1.50, 0.26, 0.07),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0xf59e0b, emissiveIntensity: 0.72 })
      );
      mapScreen.position.set(0, 2.48, -8.37);
      rootGroup.add(farWallL, farWallR, farDoorFrame, farDoorGlass, mapFrame, mapScreen);

      // Mahogany Sidewalls, Wooden Windowsills, Panoramic Glass, Tulip-Glass Wall Lamps & Brass Luggage Racks with Suitcases!
      tulipHalos.length = 0;
      const petalTex = getSakuraPetalTexture();
      const petalMat = new THREE.MeshBasicMaterial({ map: petalTex, transparent: true, side: THREE.DoubleSide });
      for (const side of [-1, 1]) {
        const sx = side * 1.56;
        const lowerWall = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.14, 0.94, 13.0)), mahoganyMat);
        lowerWall.position.set(sx, 0.48, -2.5);
        rootGroup.add(lowerWall);

        // Detailed bevelled mahogany windowsill + occasional resting pink sakura petals!
        const sill = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 12.6), mahoganyMat);
        sill.position.set(side * 1.48, 0.96, -2.5);
        rootGroup.add(sill);
        for (const pz of [-0.6, -2.9, -5.1]) {
          const pet = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.06), petalMat);
          pet.rotation.x = -Math.PI / 2;
          pet.rotation.z = pz * 1.4;
          pet.position.set(side * 1.44, 0.996, pz);
          rootGroup.add(pet);
        }

        const upperValance = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.16, 0.44, 13.0)), mahoganyMat);
        upperValance.position.set(sx, 2.50, -2.5);
        rootGroup.add(upperValance);

        // Window Mullion Pillars + Glowing Tulip-Glass Sconce Lamps!
        for (const pz of [2.2, -0.2, -2.6, -5.0, -7.4]) {
          const pillar = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.18, 1.38, 0.24)), mahoganyMat);
          pillar.position.set(sx, 1.64, pz);
          rootGroup.add(pillar);

          if (pz === -0.2 || pz === -2.6 || pz === -5.0) {
            // Vintage Tulip-Glass Wall Lamp on brass bracket
            const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.04, 0.04), brassMat);
            bracket.position.set(side * 1.42, 1.98, pz);
            const tulip = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.14, 12), tulipBulbMat);
            tulip.position.set(side * 1.36, 2.04, pz);
            rootGroup.add(bracket, tulip);

            const halo = createBloomHaloSprite({ color: 0xffd166, scale: 1.05, opacity: isDark ? 0.48 : 0.18 });
            halo.position.set(side * 1.34, 2.04, pz);
            rootGroup.add(halo);
            tulipHalos.push(halo);
          }
        }

        // Panoramic Fresnel Glass Panes
        for (const wz of [1.0, -1.4, -3.8, -6.2]) {
          const pane = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.24, 2.12), glassMat);
          pane.position.set(sx, 1.62, wz);
          rootGroup.add(pane);
        }

        // Overhead Brass Luggage Racks + Vintage Leather Suitcases
        const rackBar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 11.4, 8), brassMat);
        rackBar.rotation.x = Math.PI / 2;
        rackBar.position.set(side * 1.12, 2.26, -2.5);
        const rackShelf = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.025, 11.2), brassMat);
        rackShelf.position.set(side * 1.30, 2.26, -2.5);
        rootGroup.add(rackBar, rackShelf);

        for (const sz of [-1.2, -4.4]) {
          const suitcase = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.24, 0.62), leatherMat);
          suitcase.position.set(side * 1.26, 2.39, sz);
          suitcase.rotation.y = side * 0.08;
          const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, 0.06), brassMat);
          clasp.position.set(side * 1.26, 2.39, sz);
          rootGroup.add(suitcase, clasp);
        }

        // Overhead Handrail & Gently Swaying Leather Grab Straps
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 11.2, 8), chromeMat);
        pole.rotation.x = Math.PI / 2;
        pole.position.set(side * 0.56, 2.38, -2.5);
        rootGroup.add(pole);

        for (const hz of [0.2, -1.8, -3.8, -5.8]) {
          const hg = new THREE.Group();
          hg.position.set(side * 0.56, 2.38, hz);
          const strap = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.30, 0.016), leatherMat);
          strap.position.y = -0.15;
          const handleRing = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.015, 8, 16), brassMat);
          handleRing.position.y = -0.34;
          hg.add(strap, handleRing);
          rootGroup.add(hg);
          grabHandles.push(hg);
        }
      }

      // Buttoned Plush Velvet Facing Seats + Contact Shadows
      for (const sz of [-0.5, -3.1, -5.7]) {
        for (const side of [-1, 1]) {
          const seatX = side * 1.02;
          const cushion = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.84, 0.18, 0.66)), velvetSeatMat);
          cushion.position.set(seatX, 0.44, sz);
          const backrest = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.84, 0.78, 0.16)), velvetSeatMat);
          backrest.position.set(seatX, 0.88, sz - 0.28);
          const antimacassar = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.22, 0.05), headrestMat);
          antimacassar.position.set(seatX, 1.16, sz - 0.19);
          const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.28, 0.58), mahoganyMat);
          armrest.position.set(side * 0.60, 0.56, sz);
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.36, 0.44), floorMat);
          leg.position.set(seatX, 0.22, sz);
          const sShadow = createContactShadowMesh(1.0, 0.88, 0.48);
          sShadow.position.set(seatX, 0.068, sz);
          rootGroup.add(cushion, backrest, antimacassar, armrest, leg, sShadow);
        }
      }

      // =====================================================================
      // 2. LIVELY ANIMATED SEATED PASSENGERS (`passenger.glb` + Skin SSS)
      // =====================================================================
      const passengerAsset = await loadGlbAsset('passenger');
      seatMixers.length = 0;
      seatedRoots.length = 0;
      const seatedDefs = [
        { x: -1.04, z: -5.45, ry: 0.32, coat: 0x3b2f63 },
        { x: 1.04, z: -3.28, ry: -0.35, coat: 0x7c2d12 },
      ];
      for (const sd of seatedDefs) {
        const inst = cloneGlbInstance(passengerAsset, {
          cloneMaterials: true,
          onMaterial: (mat, meshName) => {
            enhanceGlbCharacterMaterial(mat, meshName, { isDark });
            if (/jacket|coat/.test((mat.name || '').toLowerCase())) {
              mat.color.setHex(sd.coat);
            }
          },
        });
        // Tuck seated passengers comfortably into seat recess so legs never clip the front cushion
        inst.root.position.set(sd.x, -0.14, sd.z);
        inst.root.rotation.y = sd.ry;
        inst.root.scale.setScalar(0.86);
        rootGroup.add(inst.root);
        seatedRoots.push(inst.root);
        const clip = inst.actions['SitRide'];
        if (clip) {
          clip.reset().setLoop(THREE.LoopRepeat, Infinity).play();
        }
        seatMixers.push(inst.mixer);
      }

      // =====================================================================
      // 3. PERSISTENT PRELOADED CONTINUOUS 1,600m MOUNT FUJI SCENIC WORLD!
      //    Built ONCE at init -> ZERO re-decoding or jumping; continuous pooled parallax!
      // =====================================================================
      skyBgMat = new THREE.MeshBasicMaterial({ color: isDark ? 0x0a1330 : 0x76c2f2, side: THREE.BackSide });
      const skyBox = new THREE.Mesh(new THREE.SphereGeometry(180, 16, 12), skyBgMat);
      rootGroup.add(skyBox);

      // --- LAYER A: DISTANT PARALLAX BACKDROP (Mount Fuji Cone + Snow Cap + Lenticular Cloud + Fuji Lake!) ---
      worldParallaxFar = new THREE.Group();
      rootGroup.add(worldParallaxFar);

      // Sculpted volcanic Mount Fuji cone clearly framed outside the left panoramic windows!
      const fujiSlopeMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x1d2b4f : 0x3b597d,
        normalMap: getBuildingNormalTexture(4, 4),
        normalScale: new THREE.Vector2(0.45, 0.45),
        roughness: 0.90,
      });
      const fujiSnowMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0xcbd8f5 : 0xffffff,
        emissive: isDark ? 0x3b588f : 0x000000,
        emissiveIntensity: isDark ? 0.35 : 0.0,
        roughness: 0.72,
      });
      const fujiGroup = new THREE.Group();
      fujiGroup.position.set(-54, -0.6, -13);
      fujiGroup.scale.setScalar(1.18);
      const fujiBase = new THREE.Mesh(new THREE.ConeGeometry(42, 24, 32, 2, true), fujiSlopeMat);
      fujiBase.position.y = 12;
      const fujiCap = new THREE.Mesh(new THREE.ConeGeometry(16.5, 9.6, 32), fujiSnowMat);
      fujiCap.position.y = 19.3;
      // Forested emerald pine foothills hugging Fuji base
      const foothillMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x0e2420 : 0x245436, roughness: 0.94 });
      for (const [fx, fz, fr, fh] of [
        [24, -18, 14, 5.5],
        [26, 2, 16, 4.8],
        [25, 22, 14, 5.8],
      ]) {
        const hill = new THREE.Mesh(new THREE.ConeGeometry(fr, fh, 12), foothillMat);
        hill.position.set(fx, fh * 0.5, fz);
        fujiGroup.add(hill);
      }
      // Iconic white lenticular cloud hovering above Mount Fuji's summit
      const lenticular = new THREE.Mesh(
        new THREE.SphereGeometry(11.0, 18, 10),
        new THREE.MeshStandardMaterial({ color: isDark ? 0x334770 : 0xffffff, roughness: 0.95, transparent: true, opacity: 0.78 })
      );
      lenticular.scale.set(1.5, 0.18, 1.3);
      lenticular.position.set(0, 26.2, 0);
      fujiGroup.add(fujiBase, fujiCap, lenticular);
      worldParallaxFar.add(fujiGroup);

      // Shimmering Reflective Fuji Lake stretched beneath the mountain!
      lakeMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x102046 : 0x2a76a8,
        roughness: 0.14,
        metalness: 0.38,
        envMapIntensity: 1.5,
      });
      const fujiLake = new THREE.Mesh(new THREE.PlaneGeometry(54, 180), lakeMat);
      fujiLake.rotation.x = -Math.PI / 2;
      fujiLake.position.set(-34, -0.4, -14);
      worldParallaxFar.add(fujiLake);

      // --- LAYER B: CONTINUOUS MIDGROUND ROUTE (Sakura -> Rice Fields -> Traditional Town -> Station -> City -> Terminus) ---
      worldRouteMid = new THREE.Group();
      rootGroup.add(worldRouteMid);

      const dummy = new THREE.Object3D();
      const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b261c, roughness: 0.92 });
      const sakuraShades = [
        new THREE.MeshStandardMaterial({ color: 0xfbcfe8, emissive: isDark ? 0x6b2848 : 0x000000, emissiveIntensity: 0.35, roughness: 0.82 }),
        new THREE.MeshStandardMaterial({ color: 0xf472b6, emissive: isDark ? 0x5c1d40 : 0x000000, emissiveIntensity: 0.30, roughness: 0.84 }),
        new THREE.MeshStandardMaterial({ color: 0xfdf2f8, emissive: isDark ? 0x4c2440 : 0x000000, emissiveIntensity: 0.25, roughness: 0.80 }),
      ];

      // Zone 1 (z = 0..-280): Layered Pink Sakura Blossom Trees along both embankments!
      const sakuraCount = profileConfig.profile === 'ultra' ? 26 : 16;
      const sTrunkInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.22, 2.4, 7), trunkMat, sakuraCount);
      const sCrownInsts = sakuraShades.map(
        (mat) => new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1.45, 1), mat, Math.ceil(sakuraCount / 3) + 2)
      );
      const cIdx = [0, 0, 0];
      for (let i = 0; i < sakuraCount; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const sx = side * (6.2 + (i % 4) * 2.2);
        const sz = -i * (270 / sakuraCount);
        dummy.position.set(sx, 0.8, sz);
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, i * 0.9, 0);
        dummy.updateMatrix();
        sTrunkInst.setMatrixAt(i, dummy.matrix);

        const shade = i % 3;
        dummy.position.set(sx, 2.55, sz);
        dummy.scale.set(1.2 + (i % 3) * 0.22, 0.88, 1.15);
        dummy.updateMatrix();
        sCrownInsts[shade].setMatrixAt(cIdx[shade]++, dummy.matrix);
      }
      worldRouteMid.add(sTrunkInst, ...sCrownInsts);

      // Zone 2 (z = -280..-520): Reflective Terraced Rice Fields + Swaying Emerald Shoots
      const paddyWaterMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x122642 : 0x3b8698, roughness: 0.16, metalness: 0.42 });
      const paddyGreenMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x163820 : 0x4d9c3a, roughness: 0.88 });
      for (const side of [-1, 1]) {
        const paddyBase = new THREE.Mesh(new THREE.PlaneGeometry(34, 240), paddyWaterMat);
        paddyBase.rotation.x = -Math.PI / 2;
        paddyBase.position.set(side * 22, -0.35, -400);
        worldRouteMid.add(paddyBase);
      }
      const shootInst = new THREE.InstancedMesh(new THREE.BoxGeometry(26, 0.36, 4.2), paddyGreenMat, 28);
      for (let i = 0; i < 28; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        dummy.position.set(side * 19, -0.18, -288 - Math.floor(i / 2) * 16.5);
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        shootInst.setMatrixAt(i, dummy.matrix);
      }
      worldRouteMid.add(shootInst);

      // Zone 3 (z = -520..-760): Traditional Japanese Lantern Town (tiled roofs, timber houses, warm glowing lanterns!)
      const houseWallMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x262120 : 0xdccbb2, roughness: 0.84 });
      const tileRoofMat = new THREE.MeshStandardMaterial({ color: 0x1d2633, roughness: 0.62, metalness: 0.22 });
      const lanternMat = new THREE.MeshStandardMaterial({ color: 0xffedd5, emissive: 0xf97316, emissiveIntensity: 2.8 });
      const houseInst = new THREE.InstancedMesh(new THREE.BoxGeometry(4.2, 3.2, 4.6), houseWallMat, 22);
      const tRoofInst = new THREE.InstancedMesh(new THREE.ConeGeometry(3.6, 1.5, 4), tileRoofMat, 22);
      const lanternInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.24, 8, 6), lanternMat, 22);
      for (let i = 0; i < 22; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const hx = side * (9.0 + (i % 3) * 3.8);
        const hz = -530 - i * 10.5;
        dummy.position.set(hx, 1.3, hz);
        dummy.scale.set(1, 0.9 + (i % 3) * 0.25, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        houseInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(hx, 3.2 + (i % 3) * 0.4, hz);
        dummy.rotation.set(0, Math.PI / 4, 0);
        dummy.updateMatrix();
        tRoofInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(hx - side * 2.3, 2.2, hz);
        dummy.scale.set(1, 1.3, 1);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        lanternInst.setMatrixAt(i, dummy.matrix);
      }
      worldRouteMid.add(houseInst, tRoofInst, lanternInst);

      // Zone 4 (z = -760..-940): Wayside Country Station Platform + Canopy + Lamps
      const stationDeck = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.2, 84), new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 }));
      stationDeck.position.set(-7.5, 0.1, -850);
      const stationCanopy = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.24, 72), tileRoofMat);
      stationCanopy.position.set(-7.5, 4.4, -850);
      worldRouteMid.add(stationDeck, stationCanopy);

      // Zone 5 (z = -940..-1240): Illuminated Metropolis City Towers
      cityFacadeMat = new THREE.MeshStandardMaterial({
        map: getBuildingFacadeTexture(isDark, 2, 3),
        normalMap: getBuildingNormalTexture(2, 3),
        normalScale: new THREE.Vector2(0.5, 0.5),
        emissive: new THREE.Color(isDark ? 0xffbe55 : 0x000000),
        emissiveMap: isDark ? getBuildingFacadeTexture(true, 2, 3) : null,
        emissiveIntensity: isDark ? 1.05 : 0.0,
        roughness: 0.55,
      });
      const towerInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cityFacadeMat, 28);
      for (let i = 0; i < 28; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const h = 10 + (i % 5) * 4.8;
        dummy.position.set(side * (12.5 + (i % 4) * 5.2), h * 0.5 - 1.5, -955 - i * 10.2);
        dummy.scale.set(5.2, h, 5.8);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        towerInst.setMatrixAt(i, dummy.matrix);
      }
      worldRouteMid.add(towerInst);

      // Zone 6 (z = -1240..-1420): Grand Glass-and-Iron Terminus Arch Canopy
      const terminusArchMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.78 });
      for (let i = 0; i < 6; i++) {
        const arch = new THREE.Mesh(new THREE.TorusGeometry(11.5, 0.35, 8, 24, Math.PI), terminusArchMat);
        arch.position.set(0, 0.4, -1260 - i * 26);
        worldRouteMid.add(arch);
      }

      // Stone Mountain Tunnel Shell around the carriage (fades in smoothly during 1420..1600m return transition!)
      const tunnelMat = new THREE.MeshStandardMaterial({
        color: 0x0c1018,
        roughness: 0.95,
        side: THREE.BackSide,
        transparent: true,
        opacity: 0.0,
      });
      tunnelShell = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 24, 16, 1, true), tunnelMat);
      tunnelShell.rotation.x = Math.PI / 2;
      tunnelShell.position.set(0, 1.5, -2.5);
      tunnelShell.visible = false;
      rootGroup.add(tunnelShell);

      // GPU Falling Sakura Petals drifting lazily outside both windows during Mount Fuji Zone!
      const pCount = Math.round(70 * profileConfig.particleScale);
      const pPos = new Float32Array(pCount * 3);
      for (let i = 0; i < pCount; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        pPos[i * 3] = side * (2.2 + Math.random() * 5.5);
        pPos[i * 3 + 1] = Math.random() * 4.2;
        pPos[i * 3 + 2] = 2.0 - Math.random() * 14.0;
      }
      const pGeo = new THREE.BufferGeometry();
      pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
      sakuraPetals = new THREE.Points(
        pGeo,
        new THREE.PointsMaterial({
          map: petalTex,
          color: 0xfbcfe8,
          size: 0.22,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
        })
      );
      rootGroup.add(sakuraPetals);

      // =====================================================================
      // 4. 900ms 3D ORIGAMI PAPER AEROPLANE (Cubic Bezier Bank Out Nearest Window!)
      // =====================================================================
      planeGroup = new THREE.Group();
      planeGroup.visible = false;
      const paperMat = new THREE.MeshStandardMaterial({
        color: 0xfffcf5,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.22,
        roughness: 0.50,
        side: THREE.DoubleSide,
      });
      const wingLGeo = new THREE.BufferGeometry();
      wingLGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, -0.32, -0.22, 0.03, 0.24, 0, -0.04, 0.18]), 3));
      wingLGeo.computeVertexNormals();
      planeWingL = new THREE.Mesh(wingLGeo, paperMat);

      const wingRGeo = new THREE.BufferGeometry();
      wingRGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, -0.32, 0, -0.04, 0.18, 0.22, 0.03, 0.24]), 3));
      wingRGeo.computeVertexNormals();
      planeWingR = new THREE.Mesh(wingRGeo, paperMat);

      planeTrail = createBloomHaloSprite({ color: 0x7dd3fc, scale: 0.42, opacity: 0.65 });
      planeTrail.position.set(0, 0, 0.24);
      planeGroup.add(planeWingL, planeWingR, planeTrail);
      rootGroup.add(planeGroup);

      const initPortrait = ctx.width / Math.max(ctx.height, 1) < 0.85;
      camera.fov = initPortrait ? 58 : 54;
      camera.aspect = Math.max(ctx.width, 1) / Math.max(ctx.height, 1);
      camera.updateProjectionMatrix();
      camera.position.set(initPortrait ? 0.44 : 0, 1.54, initPortrait ? 2.02 : 2.25);
      camera.lookAt(initPortrait ? -0.92 : 0, 1.46, initPortrait ? -4.8 : -6.5);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      const state = sharedRef.current;

      // 1. Forum visibility-coded lighting (Public=Warm Amber, Private=Teal, Hidden=Violet)
      const visMode: ForumLightingMode = state.forumVisibility || 'public';
      if (visMode !== lastVisMode && accentFillLight) {
        lastVisMode = visMode;
        accentFillLight.color.setHex(VIS_COLORS[visMode]);
      }

      // 2. Continuous S-Curve 5-Minute Scenic World Progression (ZERO abrupt jumps!)
      const routeSpeed = ROUTE_LENGTH / ROUND_TRIP_SECONDS; // ~5.33 m/s scenic cruise
      // Smooth slowdown near wayside station (850m) & terminus (1330m)
      const nearStation = Math.exp(-Math.pow((journeyDist - 850) / 55, 2));
      const nearTerminus = Math.exp(-Math.pow((journeyDist - 1330) / 65, 2));
      const speedFactor = 1.0 - 0.52 * Math.max(nearStation, nearTerminus);
      journeyDist = (journeyDist + dt * routeSpeed * speedFactor) % ROUTE_LENGTH;

      // Smooth Tunnel Transition (1420..1600m) masks seamless return to Mount Fuji!
      let tunnelMix = 0;
      if (journeyDist > 1420) {
        const inT = THREE.MathUtils.smoothstep(journeyDist, 1420, 1465);
        const outT = 1.0 - THREE.MathUtils.smoothstep(journeyDist, 1555, 1600);
        tunnelMix = inT * outT;
      }

      if (tunnelShell) {
        tunnelShell.visible = tunnelMix > 0.02;
        (tunnelShell.material as THREE.MeshStandardMaterial).opacity = tunnelMix * 0.96;
      }

      // Inside tunnels: dim exterior sunlight and bring warm carriage tulip lamps forward!
      if (sunThroughWindow) {
        const baseSun = ctx.isDark ? 0.85 : 1.95;
        sunThroughWindow.intensity = baseSun * (1 - tunnelMix * 0.92);
      }
      if (interiorLight) {
        const baseInt = ctx.isDark ? 15.0 : 9.5;
        interiorLight.intensity = baseInt + tunnelMix * 8.5;
      }
      if (tulipBulbMat) {
        tulipBulbMat.emissiveIntensity = (ctx.isDark ? 2.9 : 1.25) + tunnelMix * 1.4;
      }
      for (const h of tulipHalos) {
        (h.material as THREE.SpriteMaterial).opacity = (ctx.isDark ? 0.48 : 0.18) + tunnelMix * 0.35;
      }

      // Advance persistent world groups smoothly (zero object allocation!)
      if (worldRouteMid) {
        worldRouteMid.position.z = journeyDist;
      }
      if (worldParallaxFar) {
        // Gentle slow alpine parallax so Mount Fuji remains majestic throughout Zone 1 & fades smoothly after
        const fujiVisible = journeyDist < 420 || journeyDist > 1540;
        worldParallaxFar.visible = fujiVisible;
        if (fujiVisible) {
          const relDist = journeyDist > 1500 ? journeyDist - ROUTE_LENGTH : journeyDist;
          worldParallaxFar.position.z = relDist * 0.18;
        }
      }

      // Falling pink sakura petals drift past carriage windows during Fuji & Rice Field zones!
      if (sakuraPetals) {
        const inSakuraZone = journeyDist < 360 || journeyDist > 1560;
        sakuraPetals.visible = inSakuraZone && tunnelMix < 0.5;
        if (sakuraPetals.visible) {
          const pAttr = sakuraPetals.geometry.getAttribute('position') as THREE.BufferAttribute;
          const arr = pAttr.array as Float32Array;
          for (let i = 0; i < arr.length; i += 3) {
            arr[i + 1] -= dt * 0.55;
            arr[i + 2] += dt * (4.2 * speedFactor);
            arr[i] += Math.sin(elapsed * 2.4 + i) * 0.008;
            if (arr[i + 1] < 0.2 || arr[i + 2] > 3.0) {
              arr[i + 1] = 3.6 + Math.random() * 0.8;
              arr[i + 2] = -10.5 - Math.random() * 3.0;
            }
          }
          pAttr.needsUpdate = true;
        }
      }

      // Gentle authentic railway bogie sway & overhead leather grab straps
      const sway = Math.sin(elapsed * 2.15) * 0.065 + Math.sin(elapsed * 5.2) * 0.015;
      for (let i = 0; i < grabHandles.length; i++) {
        grabHandles[i].rotation.z = sway + Math.sin(elapsed * 2.6 + i * 0.7) * 0.025;
      }
      for (const m of seatMixers) m.update(dt);
      // Natural subtle gazing/reading sway on seated commuters
      for (let i = 0; i < seatedRoots.length; i++) {
        seatedRoots[i].rotation.y = (i === 0 ? 0.32 : -0.35) + Math.sin(elapsed * 0.55 + i * 2.1) * 0.08;
      }

      // Subtle cabin vibration + <= 4 deg gyro parallax + panoramic portrait window view of Mount Fuji!
      const isPortrait = ctx.width / Math.max(ctx.height, 1) < 0.85;
      const desiredFov = isPortrait ? 58 : 54;
      if (ctx.camera.fov !== desiredFov) {
        ctx.camera.fov = desiredFov;
        ctx.camera.updateProjectionMatrix();
      }
      ctx.camera.position.set(
        (isPortrait ? 0.44 : 0) + Math.sin(elapsed * 1.8) * 0.014 + ctx.gyroTilt.x * 0.14,
        1.54 + Math.sin(elapsed * 4.4) * 0.005 + ctx.gyroTilt.y * 0.08,
        isPortrait ? 2.02 : 2.25
      );
      ctx.camera.lookAt(
        (isPortrait ? -0.92 : 0) + ctx.gyroTilt.x * 0.22,
        1.46 + ctx.gyroTilt.y * 0.12,
        isPortrait ? -4.8 : -6.5
      );

      // 3. 900ms Cubic Bezier Origami Paper Aeroplane Flight (triggered ONLY on confirmed message send!)
      if (state.planeLaunchKey !== lastLaunchKey) {
        lastLaunchKey = state.planeLaunchKey;
        planeTime = 0;
      }
      if (planeGroup && planeWingL && planeWingR && planeTime >= 0) {
        planeTime += dt;
        const u = planeTime / PLANE_DURATION;
        if (u >= 1) {
          planeGroup.visible = false;
          planeTime = -1;
        } else {
          planeGroup.visible = true;
          // Initial origami fold-crease animation (u = 0..0.18)
          const foldAngle = (1 - THREE.MathUtils.smoothstep(u, 0, 0.18)) * 0.85;
          planeWingL.rotation.z = -foldAngle;
          planeWingR.rotation.z = foldAngle;

          // Cubic Bezier banking smoothly through the nearest left panoramic window (-1.56) into the rushing Fuji vista!
          const omt = 1 - u;
          const x = 3 * omt * omt * u * 0.35 + 3 * omt * u * u * -1.35 + u * u * u * -3.85;
          const y = omt * omt * omt * 0.88 + 3 * omt * omt * u * 1.56 + 3 * omt * u * u * 1.72 + u * u * u * 1.98;
          const z = omt * omt * omt * 1.38 + 3 * omt * omt * u * -0.1 + 3 * omt * u * u * -1.55 + u * u * u * -4.2;

          planeGroup.position.set(x, y, z);
          planeGroup.rotation.set(
            THREE.MathUtils.lerp(0.24, -0.08, u),
            THREE.MathUtils.lerp(0.18, 0.82, u),
            THREE.MathUtils.lerp(0.0, 0.52, Math.sin(u * Math.PI))
          );
          const sc = u < 0.72 ? 1.0 : THREE.MathUtils.lerp(1.0, 0.16, (u - 0.72) / 0.28);
          planeGroup.scale.setScalar(sc);
          if (planeTrail) {
            (planeTrail.material as THREE.SpriteMaterial).opacity = Math.sin(u * Math.PI) * 0.75;
          }
        }
      }
    },

    onThemeChange(isDark: boolean, ctx: Scene3DContext) {
      applyTheme(isDark, ctx.renderer, ctx.scene);
    },

    dispose() {
      envHandle?.dispose();
      if (rootGroup) disposeObject3D(rootGroup);
      grabHandles.length = 0;
      seatMixers.length = 0;
      seatedRoots.length = 0;
      tulipHalos.length = 0;
    },
  };
}
