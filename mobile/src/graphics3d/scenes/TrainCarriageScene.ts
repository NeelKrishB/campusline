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
  getBuildingFacadeTexture,
  getBuildingNormalTexture,
  getGlassRoughnessTexture,
  getWalnutWoodTexture,
  getWoodNormalTexture,
  loadGlbAsset,
  type Scene3DContext,
  type Scene3DController,
} from '../index';

export interface TrainCarriageSharedState {
  /** Increment each time a chat message is confirmed sent -> launches 3D origami aeroplane out the window! */
  planeLaunchKey: number;
}

/**
 * Phase 6B+: Immersive 3D Express Train Carriage Interior & Physical Paper Aeroplane Flight.
 * - Full PBR Normal + Roughness + Baked Corner AO on mahogany wainscoting, plush seats, chrome/brass rails.
 * - Panoramic window glazing with Fresnel sheen + rushing golden-lit cityscape outside.
 * - Rigged seated Blender `passenger.glb` commuters with Subsurface Scattering (SSS) skin & contact shadows.
 * - Warm golden ceiling cove bloom halos + 3D origami aeroplane launching out the window on sent messages.
 */
export function createTrainCarriageController(
  sharedRef: { current: TrainCarriageSharedState }
): Scene3DController {
  let rootGroup: THREE.Group | null = null;
  let envTex: THREE.Texture | null = null;
  let exteriorGroup: THREE.Group | null = null;
  let planeGroup: THREE.Group | null = null;
  let interiorLight: THREE.PointLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let exteriorMat: THREE.MeshStandardMaterial | null = null;
  let skyBgMat: THREE.MeshBasicMaterial | null = null;
  let coveLightMat: THREE.MeshStandardMaterial | null = null;
  const coveHalos: THREE.Sprite[] = [];
  const grabHandles: THREE.Group[] = [];
  const seatMixers: THREE.AnimationMixer[] = [];

  let lastLaunchKey = 0;
  let planeTime = -1;
  const PLANE_DURATION = 1.15;

  const applyTheme = (isDark: boolean, renderer: THREE.WebGLRenderer, scene: THREE.Scene) => {
    scene.background = new THREE.Color(isDark ? 0x050a18 : 0x6ec3f4);
    renderer.toneMappingExposure = isDark ? 1.14 : 1.05;
    if (skyBgMat) {
      skyBgMat.color.setHex(isDark ? 0x071028 : 0x86d0fa);
    }
    if (exteriorMat) {
      exteriorMat.map = getBuildingFacadeTexture(isDark, 2, 3);
      exteriorMat.emissive.setHex(isDark ? 0xffbe55 : 0x000000);
      exteriorMat.emissiveMap = isDark ? getBuildingFacadeTexture(true, 2, 3) : null;
      exteriorMat.emissiveIntensity = isDark ? 0.98 : 0.0;
      exteriorMat.needsUpdate = true;
    }
    if (interiorLight) {
      interiorLight.intensity = isDark ? 14.0 : 9.2;
    }
    if (coveLightMat) {
      coveLightMat.emissiveIntensity = isDark ? 2.8 : 1.15;
    }
    for (const h of coveHalos) {
      (h.material as THREE.SpriteMaterial).opacity = isDark ? 0.44 : 0.16;
    }
    if (hemiLight) {
      hemiLight.color.setHex(isDark ? 0x456099 : 0xfff5e4);
      hemiLight.groundColor.setHex(isDark ? 0x2b1b10 : 0x3b2a1c);
      hemiLight.intensity = isDark ? 0.92 : 1.25;
    }
    const nextEnv = buildProceduralEnvMap(renderer, isDark);
    envTex?.dispose();
    envTex = nextEnv;
    scene.environment = envTex;
  };

  return {
    async init(ctx: Scene3DContext) {
      const { scene, camera, renderer, isDark } = ctx;
      scene.background = new THREE.Color(isDark ? 0x050a18 : 0x6ec3f4);
      renderer.toneMappingExposure = isDark ? 1.14 : 1.05;
      envTex = buildProceduralEnvMap(renderer, isDark);
      scene.environment = envTex;

      rootGroup = new THREE.Group();
      scene.add(rootGroup);

      hemiLight = new THREE.HemisphereLight(
        isDark ? 0x456099 : 0xfff5e4,
        isDark ? 0x2b1b10 : 0x3b2a1c,
        isDark ? 0.92 : 1.25
      );
      scene.add(hemiLight);

      interiorLight = new THREE.PointLight(0xffd27a, isDark ? 14.0 : 9.2, 15, 1.35);
      interiorLight.position.set(0, 2.45, -1.8);
      scene.add(interiorLight);

      const sunThroughWindow = new THREE.DirectionalLight(
        isDark ? 0xffcb6e : 0xfff4d6,
        isDark ? 0.95 : 1.85
      );
      sunThroughWindow.position.set(-8, 4.5, -2);
      scene.add(sunThroughWindow);

      // Shared Full PBR Materials (Normal + Roughness + Baked Corner AO + Fresnel Glass/Brass)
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
      const creamPanelMat = new THREE.MeshStandardMaterial({
        color: 0xede5d6,
        aoMap: cornerAo,
        aoMapIntensity: 0.45,
        roughness: 0.60,
      });
      const floorMat = new THREE.MeshStandardMaterial({
        color: 0x1e2636,
        aoMap: cornerAo,
        aoMapIntensity: 0.55,
        roughness: 0.72,
      });
      const plushSeatMat = new THREE.MeshStandardMaterial({
        color: 0x1e3a6d,
        aoMap: cornerAo,
        aoMapIntensity: 0.5,
        roughness: 0.86,
      });
      const headrestMat = new THREE.MeshStandardMaterial({ color: 0xf4ecd8, roughness: 0.76 });
      const chromeMat = new THREE.MeshStandardMaterial({
        color: 0xe6e0d2,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughnessMap: metalRough,
        roughness: 0.18,
        metalness: 0.94,
        envMapIntensity: 1.55,
      });
      const brassMat = new THREE.MeshStandardMaterial({
        color: 0xe2ad42,
        normalMap: metalNormal,
        normalScale: new THREE.Vector2(0.3, 0.3),
        roughnessMap: metalRough,
        roughness: 0.22,
        metalness: 0.94,
        envMapIntensity: 1.6,
      });
      const glassMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0xffe4b5 : 0xcbe8fa,
        roughnessMap: getGlassRoughnessTexture(),
        roughness: 0.06,
        metalness: 0.18,
        transparent: true,
        opacity: 0.22,
        envMapIntensity: 1.65,
      });
      applyFresnelRimEnhancement(glassMat, {
        color: isDark ? 0xfcd34d : 0xdff2ff,
        intensity: 0.72,
        power: 2.5,
        cacheKey: 'cl_fresnel_carriage_glass',
      });

      coveLightMat = new THREE.MeshStandardMaterial({
        color: 0xfffbeb,
        emissive: 0xffc857,
        emissiveIntensity: isDark ? 2.8 : 1.15,
      });

      // =====================================================================
      // 1. CARRIAGE FLOOR, VAULTED CEILING, WARM COVE LIGHTING & FAR VESTIBULE DOOR
      // =====================================================================
      const floor = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(3.2, 0.12, 12.5)), floorMat);
      floor.position.set(0, 0, -2.5);
      rootGroup.add(floor);

      const runner = new THREE.Mesh(
        ensureUv2(new THREE.BoxGeometry(0.95, 0.02, 12.2)),
        new THREE.MeshStandardMaterial({ color: 0x7c2d12, aoMap: cornerAo, aoMapIntensity: 0.4, roughness: 0.88 })
      );
      runner.position.set(0, 0.07, -2.5);
      rootGroup.add(runner);

      const ceiling = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(3.1, 0.14, 12.5)), creamPanelMat);
      ceiling.position.set(0, 2.75, -2.5);
      rootGroup.add(ceiling);

      // Warm recessed ceiling LED cove lighting strips + subtle selective golden halos
      coveHalos.length = 0;
      for (const sx of [-0.75, 0.75]) {
        const cove = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 11.4), coveLightMat);
        cove.position.set(sx, 2.66, -2.5);
        rootGroup.add(cove);

        for (const hz of [-0.6, -4.4]) {
          const halo = createBloomHaloSprite({
            color: 0xffd166,
            scale: 1.5,
            opacity: isDark ? 0.44 : 0.16,
          });
          halo.position.set(sx, 2.58, hz);
          rootGroup.add(halo);
          coveHalos.push(halo);
        }
      }

      const farWallL = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(1.05, 2.75, 0.16)), woodMat);
      farWallL.position.set(-1.05, 1.38, -8.4);
      rootGroup.add(farWallL);
      const farWallR = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(1.05, 2.75, 0.16)), woodMat);
      farWallR.position.set(1.05, 1.38, -8.4);
      rootGroup.add(farWallR);
      const farDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.08, 2.25, 0.12), chromeMat);
      farDoorFrame.position.set(0, 1.18, -8.42);
      rootGroup.add(farDoorFrame);
      const farDoorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.65, 0.14), glassMat);
      farDoorGlass.position.set(0, 1.42, -8.42);
      rootGroup.add(farDoorGlass);

      const mapFrame = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.34, 0.06), brassMat);
      mapFrame.position.set(0, 2.46, -8.3);
      rootGroup.add(mapFrame);
      const mapScreen = new THREE.Mesh(
        new THREE.BoxGeometry(1.45, 0.25, 0.07),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: 0xf59e0b, emissiveIntensity: 0.72 })
      );
      mapScreen.position.set(0, 2.46, -8.29);
      rootGroup.add(mapScreen);

      // =====================================================================
      // 2. SIDEWALLS, PANORAMIC FRESNEL WINDOWS, LUGGAGE RACKS, GRAB HANDLES & SEATS
      // =====================================================================
      grabHandles.length = 0;
      for (const side of [-1, 1]) {
        const wx = side * 1.56;
        const lowerWall = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.12, 1.05, 12.2)), woodMat);
        lowerWall.position.set(wx, 0.52, -2.5);
        rootGroup.add(lowerWall);

        const upperWall = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.12, 0.58, 12.2)), creamPanelMat);
        upperWall.position.set(wx, 2.48, -2.5);
        rootGroup.add(upperWall);

        for (let m = 0; m < 5; m++) {
          const mz = 2.5 - m * 2.65;
          const mullion = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.14, 1.25, 0.28)), woodMat);
          mullion.position.set(wx, 1.62, mz);
          rootGroup.add(mullion);
        }

        for (let w = 0; w < 4; w++) {
          const wz = 1.18 - w * 2.65;
          const pane = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.12, 2.34), glassMat);
          pane.position.set(wx, 1.62, wz);
          rootGroup.add(pane);
          const sill = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 2.4), brassMat);
          sill.position.set(wx - side * 0.02, 1.05, wz);
          rootGroup.add(sill);
        }

        const rackBar = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 11.4, 8), chromeMat);
        rackBar.rotation.x = Math.PI / 2;
        rackBar.position.set(side * 1.02, 2.18, -2.5);
        rootGroup.add(rackBar);
        const rackShelf = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.025, 11.4), glassMat);
        rackShelf.position.set(side * 1.26, 2.18, -2.5);
        rootGroup.add(rackShelf);

        const grabRail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 10.6, 8), chromeMat);
        grabRail.rotation.x = Math.PI / 2;
        grabRail.position.set(side * 0.62, 2.38, -2.5);
        rootGroup.add(grabRail);

        for (let g = 0; g < 4; g++) {
          const hg = new THREE.Group();
          hg.position.set(side * 0.62, 2.38, 0.8 - g * 2.2);
          const strap = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.24, 0.012), woodMat);
          strap.position.y = -0.12;
          hg.add(strap);
          const loop = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 8, 16), brassMat);
          loop.position.y = -0.26;
          hg.add(loop);
          rootGroup.add(hg);
          grabHandles.push(hg);
        }

        // Detailed Plush Facing Commuter Seats + Grounded Soft Contact Shadows
        for (const sz of [0.2, -2.5, -5.2]) {
          const seatBase = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.86, 0.18, 0.62)), plushSeatMat);
          seatBase.position.set(side * 1.04, 0.46, sz);
          rootGroup.add(seatBase);
          const seatBack = new THREE.Mesh(ensureUv2(new THREE.BoxGeometry(0.86, 0.78, 0.14)), plushSeatMat);
          seatBack.position.set(side * 1.04, 0.88, sz - 0.28);
          rootGroup.add(seatBack);
          const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.18, 0.16), headrestMat);
          headrest.position.set(side * 1.04, 1.24, sz - 0.27);
          rootGroup.add(headrest);
          const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.56), woodMat);
          armrest.position.set(side * 0.62, 0.66, sz);
          rootGroup.add(armrest);

          const seatShadow = createContactShadowMesh(1.05, 0.95, 0.58);
          seatShadow.position.set(side * 1.04, 0.068, sz);
          rootGroup.add(seatShadow);
        }
      }

      // =====================================================================
      // 3. RIGGED BLENDER SEATED COMMUTER PASSENGERS (`passenger.glb`) + SKIN SSS
      // =====================================================================
      seatMixers.length = 0;
      const passengerAsset = await loadGlbAsset('passenger');
      const seatPlacements = [
        { x: -1.04, z: -2.24, ry: 0.12 },
        { x: 1.04, z: -4.94, ry: -0.15 },
      ];
      for (const sp of seatPlacements) {
        const inst = cloneGlbInstance(passengerAsset, {
          cloneMaterials: true,
          onMaterial: (mat, meshName) => enhanceGlbCharacterMaterial(mat, meshName, { isDark }),
        });
        inst.root.position.set(sp.x, 0.04, sp.z);
        inst.root.rotation.y = sp.ry;
        inst.root.scale.setScalar(0.95);
        rootGroup.add(inst.root);
        const clip = inst.actions.Seated;
        if (clip) clip.setLoop(THREE.LoopRepeat, Infinity).play();
        seatMixers.push(inst.mixer);
      }

      // =====================================================================
      // 4. RUSHING 3D GOLDEN-LIT EXTERIOR ENVIRONMENT VISIBLE OUTSIDE PANORAMIC WINDOWS
      // =====================================================================
      exteriorGroup = new THREE.Group();
      rootGroup.add(exteriorGroup);

      skyBgMat = new THREE.MeshBasicMaterial({ color: isDark ? 0x071028 : 0x86d0fa, side: THREE.DoubleSide });
      for (const sx of [-28, 28]) {
        const skyWall = new THREE.Mesh(new THREE.PlaneGeometry(90, 42), skyBgMat);
        skyWall.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
        skyWall.position.set(sx, 8, -4);
        rootGroup.add(skyWall);
      }

      exteriorMat = new THREE.MeshStandardMaterial({
        map: getBuildingFacadeTexture(isDark, 2, 3),
        normalMap: getBuildingNormalTexture(2, 3),
        normalScale: new THREE.Vector2(0.5, 0.5),
        emissive: new THREE.Color(isDark ? 0xffbe55 : 0x000000),
        emissiveMap: isDark ? getBuildingFacadeTexture(true, 2, 3) : null,
        emissiveIntensity: isDark ? 0.98 : 0.0,
        roughness: 0.62,
      });
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.36 });
      for (let i = 0; i < 16; i++) {
        const ez = -32 + i * 5.2;
        const side = i % 2 === 0 ? -1 : 1;
        const bldg = new THREE.Mesh(
          new THREE.BoxGeometry(4.5, 6 + (i % 4) * 3.5, 4.0),
          exteriorMat
        );
        bldg.position.set(side * (11 + (i % 3) * 4.5), 2.5, ez);
        exteriorGroup.add(bldg);

        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 7.5, 6), poleMat);
        pole.position.set(side * 4.2, 2.2, ez);
        exteriorGroup.add(pole);
      }

      // =====================================================================
      // 5. REAL 3D FOLDED ORIGAMI PAPER AEROPLANE MESH (Flies Out Window on Send!)
      // =====================================================================
      planeGroup = new THREE.Group();
      planeGroup.visible = false;
      const paperGeo = new THREE.BufferGeometry();
      const verts = new Float32Array([
        0, 0, -0.34,   -0.24, 0.03, 0.24,   -0.04, 0.0, 0.20,
        0, 0, -0.34,    0.04, 0.0, 0.20,     0.24, 0.03, 0.24,
        0, 0, -0.34,   -0.04, 0.0, 0.20,     0.0, -0.09, 0.22,
        0, 0, -0.34,    0.0, -0.09, 0.22,    0.04, 0.0, 0.20,
      ]);
      paperGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      paperGeo.computeVertexNormals();
      const paperMat = new THREE.MeshStandardMaterial({
        color: 0xfffdf5,
        emissive: 0xfbbf24,
        emissiveIntensity: 0.32,
        roughness: 0.42,
        side: THREE.DoubleSide,
      });
      planeGroup.add(new THREE.Mesh(paperGeo, paperMat));
      rootGroup.add(planeGroup);

      camera.fov = 52;
      camera.updateProjectionMatrix();
      camera.position.set(0.0, 1.56, 2.85);
      camera.lookAt(0.0, 1.44, -4.5);
    },

    update(dt: number, elapsed: number, ctx: Scene3DContext) {
      const railSway = Math.sin(elapsed * 2.6) * 0.025;
      const railBump = Math.sin(elapsed * 7.2) * 0.008;
      ctx.camera.position.set(railSway, 1.56 + railBump, 2.85);
      ctx.camera.lookAt(railSway * 0.4, 1.44, -4.5);

      for (let i = 0; i < grabHandles.length; i++) {
        grabHandles[i].rotation.z = Math.sin(elapsed * 2.6 + i * 0.4) * 0.14;
      }

      for (const m of seatMixers) {
        m.update(dt);
      }

      if (exteriorGroup) {
        exteriorGroup.position.z = (exteriorGroup.position.z + dt * 11.5) % 10.4;
      }

      const state = sharedRef.current;
      if (state.planeLaunchKey > lastLaunchKey) {
        lastLaunchKey = state.planeLaunchKey;
        planeTime = 0;
      }

      if (planeGroup && planeTime >= 0) {
        planeTime += dt;
        const t = planeTime / PLANE_DURATION;
        if (t >= 1) {
          planeGroup.visible = false;
          planeTime = -1;
        } else {
          planeGroup.visible = true;
          const ease = 1 - Math.pow(1 - t, 2.2);
          const x = THREE.MathUtils.lerp(0.32, -4.8, ease * ease);
          const y = 1.05 + Math.sin(t * Math.PI * 0.82) * 0.78 + t * 0.45;
          const z = THREE.MathUtils.lerp(1.75, -2.6, ease);
          planeGroup.position.set(x, y, z);

          planeGroup.rotation.set(
            0.22 - t * 0.12,
            THREE.MathUtils.lerp(0.15, 1.15, ease),
            THREE.MathUtils.lerp(0.05, 0.52, ease)
          );
          const scl = t < 0.7 ? 1.15 : THREE.MathUtils.lerp(1.15, 0.15, (t - 0.7) / 0.3);
          planeGroup.scale.setScalar(scl);
        }
      }
    },

    onThemeChange(isDark: boolean, ctx: Scene3DContext) {
      applyTheme(isDark, ctx.renderer, ctx.scene);
    },

    dispose() {
      envTex?.dispose();
      if (rootGroup) disposeObject3D(rootGroup);
      for (const m of seatMixers) m.stopAllAction();
      seatMixers.length = 0;
      coveHalos.length = 0;
    },
  };
}
