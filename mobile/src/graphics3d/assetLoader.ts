import { Platform } from 'react-native';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ensureNative3DPolyfills } from './glCompat';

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
let gltfLoaderSingleton: GLTFLoader | null = null;

function getGltfLoader(): GLTFLoader {
  ensureNative3DPolyfills();
  if (!gltfLoaderSingleton) {
    gltfLoaderSingleton = new GLTFLoader();
  }
  return gltfLoaderSingleton;
}

function validateGlbMagic(buf: ArrayBuffer, label: string): ArrayBuffer {
  if (!buf || buf.byteLength < 20) {
    throw new Error(`3D asset '${label}' is empty or truncated (${buf?.byteLength ?? 0} bytes)`);
  }
  const view = new Uint8Array(buf, 0, 4);
  // Magic bytes "glTF" (0x67, 0x6c, 0x54, 0x46)
  if (view[0] !== 0x67 || view[1] !== 0x6c || view[2] !== 0x54 || view[3] !== 0x46) {
    const sig = Array.from(view)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(' ');
    throw new Error(
      `3D asset '${label}' is not a valid binary GLB (magic=${sig}, bytes=${buf.byteLength})`
    );
  }
  return buf;
}

async function readLocalFileArrayBuffer(localUri: string): Promise<ArrayBuffer> {
  const file = new File(localUri);
  const bytes = await file.bytes();
  // Always slice exact view bounds in case native TypedArray shares a larger backing ArrayBuffer
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function fetchUrlArrayBuffer(url: string, label: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching 3D asset '${label}' from ${url}`);
  }
  return res.arrayBuffer();
}

async function fetchModuleArrayBuffer(key: ModelAssetKey, moduleRef: number): Promise<ArrayBuffer> {
  const asset = Asset.fromModule(moduleRef);
  if (Platform.OS === 'web') {
    const buf = await fetchUrlArrayBuffer(asset.uri, key);
    return validateGlbMagic(buf, key);
  }

  // iOS & Android: resilient multi-path loader (Expo Asset cache -> File.bytes -> fetch localUri -> fetch asset.uri)
  const errors: string[] = [];
  let localUri: string | null = asset.localUri || null;

  try {
    await asset.downloadAsync();
    localUri = asset.localUri || asset.uri || null;
  } catch (err: any) {
    errors.push(`downloadAsync: ${err?.message || String(err)}`);
    localUri = asset.localUri || asset.uri || null;
  }

  // Path 1: Local file:// URI via Expo SDK 58 File.bytes()
  if (localUri && localUri.startsWith('file://')) {
    try {
      const buf = await readLocalFileArrayBuffer(localUri);
      return validateGlbMagic(buf, key);
    } catch (err: any) {
      errors.push(`File.bytes(${localUri}): ${err?.message || String(err)}`);
    }

    // Path 2: Fallback fetch() on file:// URI (supported by RN/Expo fetch on iOS)
    try {
      const buf = await fetchUrlArrayBuffer(localUri, key);
      return validateGlbMagic(buf, key);
    } catch (err: any) {
      errors.push(`fetch(localUri): ${err?.message || String(err)}`);
    }
  }

  // Path 3: Direct HTTP(S) fetch (Metro dev server or remote bundle URI)
  const fetchCandidate =
    localUri && (localUri.startsWith('http://') || localUri.startsWith('https://'))
      ? localUri
      : asset.uri;

  if (fetchCandidate) {
    try {
      const buf = await fetchUrlArrayBuffer(fetchCandidate, key);
      return validateGlbMagic(buf, key);
    } catch (err: any) {
      errors.push(`fetch(${fetchCandidate}): ${err?.message || String(err)}`);
    }
  }

  throw new Error(
    `Failed to load native GLB '${key}' (uri=${asset.uri}, localUri=${asset.localUri}): ${errors.join(' | ')}`
  );
}

function parseGlbBuffer(buffer: ArrayBuffer): Promise<GLTF> {
  const loader = getGltfLoader();
  return new Promise((resolve, reject) => {
    try {
      loader.parse(
        buffer,
        '',
        (gltf) => resolve(gltf),
        (err) => reject(err instanceof Error ? err : new Error(String(err)))
      );
    } catch (syncErr) {
      reject(syncErr instanceof Error ? syncErr : new Error(String(syncErr)));
    }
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
    const t0 = Date.now();
    ensureNative3DPolyfills();
    const buf = await fetchModuleArrayBuffer(key, MODEL_MODULES[key]);
    const gltf = await parseGlbBuffer(buf);

    let meshCount = 0;
    gltf.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        meshCount += 1;
        mesh.frustumCulled = true;
      }
    });

    console.log(
      `[CampusLine3D:asset] Loaded '${key}.glb' (${buf.byteLength}B, ${meshCount} meshes, ${(gltf.animations || []).length} clips) in ${Date.now() - t0}ms`
    );

    return {
      scene: gltf.scene,
      animations: gltf.animations || [],
    };
  })().catch((err) => {
    console.error(`[CampusLine3D:asset] Failed loading '${key}.glb':`, err?.message || err);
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
  ensureNative3DPolyfills();
  for (const k of keys) {
    loadGlbAsset(k).catch(() => {});
  }
}
