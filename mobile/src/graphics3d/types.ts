import type * as THREE from 'three';

export type SceneQualityTier = 'high' | 'medium' | 'low';

export interface ScenePerfMetrics {
  sceneId: string;
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  quality: SceneQualityTier;
  platform: string;
  isDark: boolean;
}

export interface Scene3DContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  quality: SceneQualityTier;
  isDark: boolean;
}

export interface Scene3DController {
  /** Called once when the WebGL context is ready to build geometry, lighting, and load GLB models. */
  init: (ctx: Scene3DContext) => Promise<void> | void;
  /** Called inside requestAnimationFrame with delta seconds (clamped <= 0.05s) and elapsed seconds. Zero React re-renders. */
  update: (dt: number, elapsed: number, ctx: Scene3DContext) => void;
  /** Called whenever Day/Night theme switches so lighting, sky, reflections, and emissive windows update live. */
  onThemeChange?: (isDark: boolean, ctx: Scene3DContext) => void;
  /** Called on viewport resize (desktop/mobile browser orientation or window resize). */
  onResize?: (width: number, height: number, ctx: Scene3DContext) => void;
  /** Called on unmount to cleanly dispose all GPU geometries, materials, and textures. */
  dispose?: () => void;
}
