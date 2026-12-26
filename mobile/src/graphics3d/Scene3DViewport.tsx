import React, { useEffect, useRef, useState } from 'react';
import { AppState, Dimensions, Platform, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import * as THREE from 'three';
import type { Scene3DContext, Scene3DController, ScenePerfMetrics, SceneQualityTier } from './types';

interface Props {
  sceneId: string;
  isDark: boolean;
  paused?: boolean;
  transparent?: boolean;
  quality?: SceneQualityTier;
  controllerFactory: () => Scene3DController;
  fallback?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: 'auto' | 'none' | 'box-none' | 'box-only';
}

declare global {
  interface Window {
    __CAMPUSLINE_3D_METRICS__?: Record<string, ScenePerfMetrics>;
  }
}

function detectQualityTier(explicit?: SceneQualityTier): SceneQualityTier {
  if (explicit) return explicit;
  const { width } = Dimensions.get('window');
  if (Platform.OS === 'web') {
    return width < 640 ? 'medium' : 'high';
  }
  // iPhone 14 Pro and modern Android phones handle high/medium smoothly with capped DPR & instancing
  return Platform.OS === 'ios' ? 'high' : 'medium';
}

function recordPerfMetrics(metrics: ScenePerfMetrics): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (!window.__CAMPUSLINE_3D_METRICS__) {
      window.__CAMPUSLINE_3D_METRICS__ = {};
    }
    window.__CAMPUSLINE_3D_METRICS__[metrics.sceneId] = metrics;
  }
}

/**
 * Reusable Cross-Platform 3D WebGL / Expo-GL Viewport.
 * - Web: HTML5 <canvas> + WebGL2Renderer with ResizeObserver, context-loss recovery & FPS telemetry.
 * - iOS & Android: Expo SDK 58 <GLView> + Three.js WebGLRenderer + gl.endFrameEXP().
 * - Zero React re-renders inside the requestAnimationFrame loop.
 * - Automatically pauses when inactive, backgrounded, or hidden.
 */
export const Scene3DViewport: React.FC<Props> = ({
  sceneId,
  isDark,
  paused = false,
  transparent = false,
  quality: qualityProp,
  controllerFactory,
  fallback = null,
  style,
  pointerEvents = 'none',
}) => {
  const [failed, setFailed] = useState(false);
  const quality = detectQualityTier(qualityProp);

  const isDarkRef = useRef(isDark);
  const pausedRef = useRef(paused);
  const ctxRef = useRef<Scene3DContext | null>(null);
  const controllerRef = useRef<Scene3DController | null>(null);
  const factoryRef = useRef(controllerFactory);
  factoryRef.current = controllerFactory;

  // Keep refs synced and notify controller on Day/Night switch without rebuilding scene!
  useEffect(() => {
    const prev = isDarkRef.current;
    isDarkRef.current = isDark;
    if (prev !== isDark && ctxRef.current && controllerRef.current?.onThemeChange) {
      ctxRef.current.isDark = isDark;
      controllerRef.current.onThemeChange(isDark, ctxRef.current);
    }
  }, [isDark]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // =========================================================================
  // WEB RENDERING PATH (Desktop & Mobile Browsers)
  // =========================================================================
  const webHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const host = webHostRef.current;
    if (!host || typeof window === 'undefined') return;

    let disposed = false;
    let rafId = 0;

    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    host.innerHTML = '';
    host.appendChild(canvas);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: quality !== 'low',
        alpha: transparent,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
    } catch {
      setFailed(true);
      return;
    }

    // Detect software WebGL rasterizers (e.g. SwiftShader / llvmpipe) to preserve responsive input & UI
    let isSoftwareGl = false;
    try {
      const glCtx = renderer.getContext();
      const dbg = glCtx.getExtension('WEBGL_debug_renderer_info');
      const gpuName = dbg ? String(glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      isSoftwareGl = /swiftshader|llvmpipe|software|mesa offscreen/i.test(gpuName);
    } catch {}

    const effectiveQuality: SceneQualityTier = isSoftwareGl ? 'low' : quality;
    const dpr = isSoftwareGl
      ? 0.75
      : Math.min(window.devicePixelRatio || 1, effectiveQuality === 'high' ? 1.75 : 1.35);
    renderer.setPixelRatio(dpr);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = effectiveQuality !== 'low';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(host.clientWidth || 360, 1);
    const initH = Math.max(host.clientHeight || 300, 1);
    renderer.setSize(initW, initH, false);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, initW / initH, 0.1, 450);

    const ctx: Scene3DContext = {
      scene,
      camera,
      renderer,
      width: initW,
      height: initH,
      quality: effectiveQuality,
      isDark: isDarkRef.current,
    };
    ctxRef.current = ctx;

    const controller = factoryRef.current();
    controllerRef.current = controller;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      pausedRef.current = true;
    };
    const onContextRestored = () => {
      pausedRef.current = paused;
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);

    // ResizeObserver for crisp desktop/mobile responsive framing
    let resizeObs: ResizeObserver | null = null;
    const handleResize = () => {
      if (disposed || !host) return;
      const w = Math.max(host.clientWidth || 1, 1);
      const h = Math.max(host.clientHeight || 1, 1);
      if (w === ctx.width && h === ctx.height) return;
      ctx.width = w;
      ctx.height = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      controller.onResize?.(w, h, ctx);
    };
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(handleResize);
      resizeObs.observe(host);
    } else {
      window.addEventListener('resize', handleResize);
    }

    let lastTime = performance.now();
    let elapsed = 0;
    let framesInWindow = 0;
    let windowStart = lastTime;
    const minFrameGapMs = isSoftwareGl ? 38 : 0; // keep software-WebGL UI input snappy (~26fps cap), hardware GPUs uncapped 60fps+

    const loop = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(loop);

      if (pausedRef.current || (typeof document !== 'undefined' && document.hidden)) {
        lastTime = now;
        return;
      }

      const elapsedMs = now - lastTime;
      if (minFrameGapMs > 0 && elapsedMs < minFrameGapMs) {
        return;
      }

      const rawDt = elapsedMs / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      elapsed += dt;

      controller.update(dt, elapsed, ctx);
      renderer.render(scene, camera);

      framesInWindow += 1;
      const spanMs = now - windowStart;
      if (spanMs >= 1000) {
        const metrics: ScenePerfMetrics = {
          sceneId,
          fps: Math.round((framesInWindow * 1000) / spanMs),
          frameTimeMs: Number((spanMs / Math.max(framesInWindow, 1)).toFixed(2)),
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          quality: effectiveQuality,
          platform: isSoftwareGl ? 'web-software' : 'web-gpu',
          isDark: ctx.isDark,
        };
        recordPerfMetrics(metrics);
        host.setAttribute('data-campusline-3d-metrics', JSON.stringify(metrics));
        framesInWindow = 0;
        windowStart = now;
      }
    };

    Promise.resolve(controller.init(ctx))
      .then(() => {
        if (!disposed) {
          lastTime = performance.now();
          rafId = requestAnimationFrame(loop);
        }
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      window.removeEventListener('resize', handleResize);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      controller.dispose?.();
      renderer.dispose();
      ctxRef.current = null;
      controllerRef.current = null;
      if (host.contains(canvas)) host.removeChild(canvas);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId, quality, transparent]);

  // =========================================================================
  // NATIVE RENDERING PATH (iOS 27 + Android via Expo SDK 58 expo-gl)
  // =========================================================================
  const nativeCleanupRef = useRef<(() => void) | null>(null);
  const appActiveRef = useRef(true);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (state) => {
      appActiveRef.current = state === 'active';
    });
    return () => {
      sub.remove();
      nativeCleanupRef.current?.();
      nativeCleanupRef.current = null;
    };
  }, []);

  const handleNativeContextCreate = async (gl: ExpoWebGLRenderingContext) => {
    // Clean up previous context if remounted
    nativeCleanupRef.current?.();

    let disposed = false;
    let rafId = 0;

    const w = Math.max(gl.drawingBufferWidth || 1, 1);
    const h = Math.max(gl.drawingBufferHeight || 1, 1);

    const mockCanvas = {
      width: w,
      height: h,
      clientWidth: w,
      clientHeight: h,
      style: {},
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLCanvasElement;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        context: gl as unknown as WebGLRenderingContext,
        canvas: mockCanvas,
        antialias: true,
        alpha: transparent,
      });
    } catch {
      setFailed(true);
      return;
    }

    renderer.setPixelRatio(1); // expo-gl drawingBuffer is already native device pixels
    renderer.setSize(w, h, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = quality === 'high';
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(46, w / h, 0.1, 450);

    const ctx: Scene3DContext = {
      scene,
      camera,
      renderer,
      width: w,
      height: h,
      quality,
      isDark: isDarkRef.current,
    };
    ctxRef.current = ctx;

    const controller = factoryRef.current();
    controllerRef.current = controller;

    nativeCleanupRef.current = () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      controller.dispose?.();
      renderer.dispose();
      ctxRef.current = null;
      controllerRef.current = null;
    };

    try {
      await controller.init(ctx);
    } catch {
      if (!disposed) setFailed(true);
      return;
    }

    let lastTime = Date.now();
    let elapsed = 0;

    const renderLoop = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(renderLoop);

      if (pausedRef.current || !appActiveRef.current) {
        lastTime = Date.now();
        return;
      }

      const now = Date.now();
      const dt = Math.min(Math.max((now - lastTime) / 1000, 0.001), 0.05);
      lastTime = now;
      elapsed += dt;

      controller.update(dt, elapsed, ctx);
      renderer.render(scene, camera);
      gl.endFrameEXP();
    };

    rafId = requestAnimationFrame(renderLoop);
  };

  if (failed) {
    return <View style={[styles.fill, style]} pointerEvents={pointerEvents}>{fallback}</View>;
  }

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.fill, style]} pointerEvents={pointerEvents}>
        <div
          ref={webHostRef}
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            overflow: 'hidden',
          }}
        />
      </View>
    );
  }

  return (
    <View style={[styles.fill, style]} pointerEvents={pointerEvents}>
      <GLView
        style={StyleSheet.absoluteFill}
        msaaSamples={quality === 'high' ? 4 : 2}
        onContextCreate={handleNativeContextCreate}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    overflow: 'hidden',
  },
});
