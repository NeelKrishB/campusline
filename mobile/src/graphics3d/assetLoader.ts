import { Platform } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

export type ModelAssetKey =
  | 'attendant'
  | 'parachutist'
  | 'passenger'
  | 'london_eye_capsule'
  | 'train_locomotive';

// Static require registry so Metro bundles every Blender-authored .glb on iOS, Android, and Web
const MODEL_MODULES: Record<ModelAssetKey, number> = {
  attendant: require('../../assets/3d/models/attendant.glb'),
  parachutist: require('../../assets/3d/models/parachutist.glb'),
  passenger: require('../../assets/3d/models/passenger.glb'),
  london_eye_capsule: require('../../assets/3d/models/london_eye_capsule.glb'),
  train_locomotive: require('../../assets/3d/models/train_locomotive.glb'),
};

export interface LoadedGlbAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

const gltfCache = new Map<ModelAssetKey, Promise<LoadedGlbAsset>>();
const gltfLoader = new GLTFLoader();

async function fetchModuleArrayBuffer(moduleRef: number): Promise<ArrayBuffer> {
  const asset = Asset.fromModule(moduleRef);
  if (Platform.OS === 'web') {
    const uri = asset.uri;
    const res = await fetch(uri);
    if (!res.ok) {
      throw new Error(`Failed to load 3D asset (${res.status}): ${uri}`);
    }
    return res.arrayBuffer();
  }

  // iOS & Android: ensure local bundle copy is downloaded, then read binary directly via SDK 58 File.arrayBuffer()
  await asset.downloadAsync();
  const localUri = asset.localUri || asset.uri;
  if (localUri.startsWith('http://') || localUri.startsWith('https://')) {
    const res = await fetch(localUri);
    if (!res.ok) throw new Error(`Failed to fetch bundled 3D asset (${res.status})`);
    return res.arrayBuffer();
  }
  const file = new File(localUri);
  return file.arrayBuffer();
}

function parseGlbBuffer(buffer: ArrayBuffer): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    gltfLoader.parse(
      buffer,
      '',
      (gltf) => resolve(gltf),
      (err) => reject(err)
    );
  });
}

/**
 * Loads and caches a Blender-authored .glb asset across iOS, Android, and Web.
 * Always use `cloneGlbInstance` when placing into a scene so cached originals stay pristine.
 */
export function loadGlbAsset(key: ModelAssetKey): Promise<LoadedGlbAsset> {
  const existing = gltfCache.get(key);
  if (existing) return existing;

  const task = (async () => {
    const buf = await fetchModuleArrayBuffer(MODEL_MODULES[key]);
    const gltf = await parseGlbBuffer(buf);
    gltf.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = true;
      }
    });
    return {
      scene: gltf.scene,
      animations: gltf.animations || [],
    };
  })().catch((err) => {
    gltfCache.delete(key);
    throw err;
  });

  gltfCache.set(key, task);
  return task;
}

/**
 * Properly clones a loaded GLB (including SkinnedMesh skeleton bindings via SkeletonUtils.clone)
 * and creates a dedicated AnimationMixer + named clip map.
 */
export function cloneGlbInstance(
  asset: LoadedGlbAsset,
  opts?: { castShadow?: boolean; receiveShadow?: boolean }
): {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Record<string, THREE.AnimationAction>;
} {
  const root = SkeletonUtils.clone(asset.scene);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      if (opts?.castShadow !== undefined) mesh.castShadow = opts.castShadow;
      if (opts?.receiveShadow !== undefined) mesh.receiveShadow = opts.receiveShadow;
      // Avoid skinned bounding-box frustum pop-out during large animations like parachute deployment
      if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
        mesh.frustumCulled = false;
      }
    }
  });

  const mixer = new THREE.AnimationMixer(root);
  const actions: Record<string, THREE.AnimationAction> = {};
  for (const clip of asset.animations) {
    actions[clip.name] = mixer.clipAction(clip);
  }
  return { root, mixer, actions };
}

/** Pre-warm commonly used models asynchronously without blocking UI startup */
export function preloadCoreModels(keys: ModelAssetKey[]): void {
  for (const k of keys) {
    loadGlbAsset(k).catch(() => {});
  }
}
