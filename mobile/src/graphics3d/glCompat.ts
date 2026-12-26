import { Platform } from 'react-native';
import type { ExpoWebGLRenderingContext } from 'expo-gl';

export interface Scene3DDiagnostic {
  sceneId: string;
  platform: string;
  stage:
    | 'mounted'
    | 'context_created'
    | 'renderer_ready'
    | 'scene_init_start'
    | 'scene_ready'
    | 'rendering'
    | 'failed';
  glVersion?: string;
  glRenderer?: string;
  glVendor?: string;
  shadingLanguageVersion?: string;
  drawingBufferWidth?: number;
  drawingBufferHeight?: number;
  maxTextureSize?: number;
  supportedExtensionsCount?: number;
  hasColorBufferFloat?: boolean;
  hasTextDecoderPolyfill?: boolean;
  firstFrameMs?: number;
  errorStage?: string;
  errorMessage?: string;
  updatedAt: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __CAMPUSLINE_3D_DIAGNOSTICS__: Record<string, Scene3DDiagnostic> | undefined;
}

let polyfillApplied = false;

/**
 * Pure-JS UTF-8 decoder fallback for Hermes / React Native 0.88 / Expo SDK 58.
 *
 * Expo's winter runtime registers `TextDecoderStream`, NOT `TextDecoder`.
 * Three.js `GLTFLoader` (`GLTFBinaryExtension`) unconditionally calls
 * `new TextDecoder().decode(uint8Array)` to decode the JSON chunk of every `.glb` file.
 * Without a working `globalThis.TextDecoder`, EVERY `.glb` load throws on native iOS/Android.
 */
class NativeUtf8TextDecoder {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;

  constructor(label: string = 'utf-8', options?: { fatal?: boolean; ignoreBOM?: boolean }) {
    this.encoding = (label || 'utf-8').toLowerCase();
    this.fatal = Boolean(options?.fatal);
    this.ignoreBOM = Boolean(options?.ignoreBOM);
  }

  decode(input?: ArrayBufferView | ArrayBuffer | null): string {
    if (!input) return '';
    let bytes: Uint8Array;
    if (input instanceof Uint8Array) {
      bytes = input;
    } else if (ArrayBuffer.isView(input)) {
      bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    } else if (input instanceof ArrayBuffer) {
      bytes = new Uint8Array(input);
    } else {
      bytes = new Uint8Array(0);
    }

    const len = bytes.length;
    if (len === 0) return '';

    let i = 0;
    // Strip UTF-8 BOM unless ignoreBOM is true
    if (!this.ignoreBOM && len >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      i = 3;
    }

    const chunks: string[] = [];
    const codeUnits: number[] = [];
    const FLUSH_SIZE = 4096;

    const flush = () => {
      if (codeUnits.length > 0) {
        chunks.push(String.fromCharCode(...codeUnits));
        codeUnits.length = 0;
      }
    };

    while (i < len) {
      const b0 = bytes[i++];
      if (b0 < 0x80) {
        codeUnits.push(b0);
      } else if ((b0 & 0xe0) === 0xc0 && i < len) {
        const b1 = bytes[i++];
        const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
        codeUnits.push(cp);
      } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
        const b1 = bytes[i++];
        const b2 = bytes[i++];
        const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
        codeUnits.push(cp);
      } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
        const b1 = bytes[i++];
        const b2 = bytes[i++];
        const b3 = bytes[i++];
        let cp =
          ((b0 & 0x07) << 18) |
          ((b1 & 0x3f) << 12) |
          ((b2 & 0x3f) << 6) |
          (b3 & 0x3f);
        if (cp > 0xffff) {
          cp -= 0x10000;
          codeUnits.push(0xd800 + (cp >> 10));
          codeUnits.push(0xdc00 + (cp & 0x3ff));
        } else {
          codeUnits.push(cp);
        }
      } else {
        codeUnits.push(0xfffd);
      }

      if (codeUnits.length >= FLUSH_SIZE) {
        flush();
      }
    }

    flush();
    return chunks.join('');
  }
}

/**
 * Ensures `globalThis.TextDecoder` works on Hermes / iOS / Android for Three.js GLTFLoader.
 * Returns true if the pure-JS polyfill was installed.
 */
export function ensureNative3DPolyfills(): boolean {
  let needsPolyfill = typeof globalThis.TextDecoder !== 'function';
  if (!needsPolyfill) {
    try {
      const sample = new Uint8Array([103, 108, 84, 70]); // "glTF"
      const decoded = new globalThis.TextDecoder('utf-8').decode(sample);
      if (decoded !== 'glTF') {
        needsPolyfill = true;
      }
    } catch {
      needsPolyfill = true;
    }
  }

  if (needsPolyfill) {
    (globalThis as unknown as { TextDecoder: typeof NativeUtf8TextDecoder }).TextDecoder =
      NativeUtf8TextDecoder;
    if (!polyfillApplied) {
      polyfillApplied = true;
      console.log('[CampusLine3D:compat] Installed native UTF-8 TextDecoder polyfill for GLTFLoader');
    }
    return true;
  }

  return polyfillApplied;
}

export interface NativeGLCapabilitiesReport {
  glVersion: string;
  glRenderer: string;
  glVendor: string;
  shadingLanguageVersion: string;
  drawingBufferWidth: number;
  drawingBufferHeight: number;
  maxTextureSize: number;
  supportedExtensionsCount: number;
  hasColorBufferFloat: boolean;
}

/**
 * Patches Expo-GL (`ExpoWebGLRenderingContext`) for full compatibility with Three.js 0.174 on iOS & Android:
 * 1. Silences unsupported `pixelStorei` WebGL parameters (`UNPACK_PREMULTIPLY_ALPHA_WEBGL`,
 *    `UNPACK_COLORSPACE_CONVERSION_WEBGL`) that spam `EXWebGLMethods.cpp` warnings.
 * 2. Coerces `undefined` pixel buffers to `null` in `texImage2D` / `texSubImage2D` / `texImage3D` /
 *    `texSubImage3D` because `EXWebGLMethodsTextures.cpp` checks `.isNull()` (throwing on `undefined`!).
 * 3. Safely guards `getExtension` so missing WebGL2 extensions (`EXT_color_buffer_float`) return `null`.
 * 4. Returns a structured OpenGL ES capability summary for runtime diagnostics.
 */
export function patchExpoGLContext(gl: ExpoWebGLRenderingContext): NativeGLCapabilitiesReport {
  const anyGl = gl as unknown as Record<string, any>;

  if (!anyGl.__campuslinePatched) {
    anyGl.__campuslinePatched = true;

    // 1. Safe pixelStorei wrapper (Expo-GL only implements UNPACK_FLIP_Y_WEBGL & UNPACK_ALIGNMENT)
    if (typeof gl.pixelStorei === 'function') {
      const origPixelStorei = gl.pixelStorei.bind(gl);
      const UNPACK_FLIP_Y_WEBGL = gl.UNPACK_FLIP_Y_WEBGL ?? 0x9240;
      const UNPACK_ALIGNMENT = gl.UNPACK_ALIGNMENT ?? 0x0cf5;
      gl.pixelStorei = ((pname: number, param: number | boolean) => {
        if (pname === UNPACK_FLIP_Y_WEBGL || pname === UNPACK_ALIGNMENT) {
          return origPixelStorei(pname, param);
        }
        // Silently ignore UNPACK_PREMULTIPLY_ALPHA_WEBGL / UNPACK_COLORSPACE_CONVERSION_WEBGL / UNPACK_ROW_LENGTH
      }) as typeof gl.pixelStorei;
    }

    // 2. Coerce `undefined` pixel args -> `null` for Expo-GL C++ `.isNull()` checks
    if (typeof gl.texImage2D === 'function') {
      const origTexImage2D = anyGl.texImage2D as (...args: any[]) => unknown;
      anyGl.texImage2D = (...args: any[]) => {
        if (args.length === 9 && args[8] === undefined) {
          args[8] = null;
        }
        return origTexImage2D.apply(gl, args);
      };
    }

    if (typeof gl.texSubImage2D === 'function') {
      const origTexSubImage2D = anyGl.texSubImage2D as (...args: any[]) => unknown;
      anyGl.texSubImage2D = (...args: any[]) => {
        if (args.length === 9 && args[8] === undefined) {
          args[8] = null;
        }
        return origTexSubImage2D.apply(gl, args);
      };
    }

    if (typeof anyGl.texImage3D === 'function') {
      const origTexImage3D = anyGl.texImage3D.bind(gl);
      anyGl.texImage3D = (...args: any[]) => {
        if (args.length >= 10 && args[9] === undefined) {
          args[9] = null;
        }
        return origTexImage3D(...args);
      };
    }

    if (typeof anyGl.texSubImage3D === 'function') {
      const origTexSubImage3D = anyGl.texSubImage3D.bind(gl);
      anyGl.texSubImage3D = (...args: any[]) => {
        if (args.length >= 11 && args[10] === undefined) {
          args[10] = null;
        }
        return origTexSubImage3D(...args);
      };
    }

    // 3. Guard getExtension against unexpected C++ throws on exotic WebGL2 extension probes
    if (typeof gl.getExtension === 'function') {
      const origGetExt = gl.getExtension.bind(gl);
      gl.getExtension = ((name: string) => {
        try {
          return origGetExt(name);
        } catch {
          return null;
        }
      }) as typeof gl.getExtension;
    }
  }

  const safeParam = (pname: number | undefined, fallback: string | number) => {
    if (pname === undefined) return fallback;
    try {
      const val = gl.getParameter(pname);
      return val ?? fallback;
    } catch {
      return fallback;
    }
  };

  let supportedExts: string[] = [];
  try {
    supportedExts = gl.getSupportedExtensions() || [];
  } catch {
    supportedExts = [];
  }

  let hasColorBufferFloat = false;
  try {
    hasColorBufferFloat = Boolean(
      gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    );
  } catch {
    hasColorBufferFloat = false;
  }

  return {
    glVersion: String(safeParam(gl.VERSION, 'unknown')),
    glRenderer: String(safeParam(gl.RENDERER, 'unknown')),
    glVendor: String(safeParam(gl.VENDOR, 'unknown')),
    shadingLanguageVersion: String(safeParam(gl.SHADING_LANGUAGE_VERSION, 'unknown')),
    drawingBufferWidth: Number(gl.drawingBufferWidth || 0),
    drawingBufferHeight: Number(gl.drawingBufferHeight || 0),
    maxTextureSize: Number(safeParam(gl.MAX_TEXTURE_SIZE, 2048)),
    supportedExtensionsCount: supportedExts.length,
    hasColorBufferFloat,
  };
}

export function record3DDiagnostic(
  sceneId: string,
  patch: Partial<Scene3DDiagnostic> & { stage: Scene3DDiagnostic['stage'] }
): Scene3DDiagnostic {
  if (!globalThis.__CAMPUSLINE_3D_DIAGNOSTICS__) {
    globalThis.__CAMPUSLINE_3D_DIAGNOSTICS__ = {};
  }
  const prev = globalThis.__CAMPUSLINE_3D_DIAGNOSTICS__[sceneId];
  const next: Scene3DDiagnostic = {
    ...(prev || { sceneId, platform: Platform.OS }),
    ...patch,
    sceneId,
    platform: Platform.OS,
    updatedAt: new Date().toISOString(),
  };
  globalThis.__CAMPUSLINE_3D_DIAGNOSTICS__[sceneId] = next;

  if (patch.stage === 'failed') {
    console.error(
      `[CampusLine3D:${sceneId}] FAILED at stage=${patch.errorStage || 'unknown'}: ${patch.errorMessage || 'Unknown error'}`,
      next
    );
  } else {
    console.log(
      `[CampusLine3D:${sceneId}] stage=${patch.stage}` +
        (next.drawingBufferWidth ? ` buf=${next.drawingBufferWidth}x${next.drawingBufferHeight}` : '') +
        (next.glVersion ? ` gl="${next.glVersion}"` : '') +
        (next.firstFrameMs !== undefined ? ` firstFrame=${next.firstFrameMs}ms` : '')
    );
  }

  return next;
}
