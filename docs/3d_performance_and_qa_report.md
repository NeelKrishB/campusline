# CampusLine 3D Visual Overhaul — Performance & QA Report

- **Branch:** `feature/campusline-3d-visual-overhaul`
- **Restore Tag:** `restore-sdk58-pre3d`
- **Backend Diff (`git diff restore-sdk58-pre3d -- backend/`):** `0` lines changed.

---

## 1. Optimization Architecture Applied

1. **Zero React Re-Renders Inside 3D Frame Loops:** All 3D scenes read mutable state refs inside `requestAnimationFrame`; `EventsFerrisWheelScreen` only triggers a React update when the rounded active pod index changes (eliminating the pre-overhaul 60 re-renders/sec `Animated.Value` listener bottleneck).
2. **Blender Mesh Merging & Multi-Material Draw-Call Reduction:**
   - `london_eye_capsule.glb`: merged 19 sub-meshes → **1 multi-material mesh** (80 KB).
   - `train_locomotive.glb`: merged 55 sub-meshes → **1 multi-material mesh** (84 KB).
   - `attendant.glb` (337 KB, 2 meshes, 1 skin, `Idle` + `ReachTearHandOver`), `parachutist.glb` (420 KB, 2 meshes, 1 skin, `Jump` + `Deploy` + `Descend` + `Land`), `passenger.glb` (310 KB, 1 mesh, 1 skin, `Walk` + `WaitIdle` + `Seated`).
   - Total binary `.glb` bundle across all 5 assets: **~1.2 MB**.
3. **Instanced Geometry (`THREE.InstancedMesh`):**
   - 144 diagonal London Eye steel rim struts → **1 draw call**.
   - 64 tensioned spoke cables → **1 draw call**.
   - 48 luminous night rim bulbs → **1 draw call**.
   - 36–64 London city skyline buildings → **1 draw call**.
   - 46 railway track sleepers → **1 draw call**.
4. **LOD & Quality Tier Scaling (`high` / `medium` / `low`):**
   - London Eye capsule count scales cleanly by quality tier (`24` high / `16` medium / `12` low) and city building count scales (`64` high/medium / `36` low).
   - Pixel ratio capped (`<= 1.75` high, `<= 1.35` medium, `0.75` software WebGL) + shadow maps automatically disabled on `low` / software WebGL.
5. **Lifecycle & Memory Management:**
   - Inactive scenes pause automatically (`paused` prop when List View or Modal covers the scene; `document.hidden` on web; `AppState` background pause on iOS/Android).
   - GLB assets cached once in memory (`gltfCache`) and pre-warmed asynchronously in `App.tsx`; explicit `disposeObject3D` + `renderer.dispose()` on unmount.
   - Graceful fallback UI rendered automatically if WebGL / `expo-gl` context creation fails.

---

## 2. Measured Browser Telemetry (Linux VM — Headless Software SwiftShader WebGL)

> **Important context:** The Linux VM runs Chromium on **CPU-emulated software WebGL (`SwiftShader`, no hardware GPU)**. Measured `drawCalls` and `triangles` reflect real scene complexity across all platforms; raw FPS on hardware GPUs (Apple A16 Bionic on iPhone 14 Pro, modern Android GPUs, Mac/Windows desktop GPUs) is dramatically higher than software CPU rasterization.

| 3D Scene (`sceneId`) | Viewport | Measured Draw Calls | Triangles | Software-WebGL FPS / Frame Time | Console / `.glb` Errors |
|---|---|---:|---:|---:|---|
| `london_eye_events` (pre-LOD, 24 pods) | `390×844` | 163 | 86,514 | 2 FPS (583 ms, CPU SwiftShader) | 0 / 0 |
| `london_eye_events` (pre-LOD, 24 pods) | `1280×800` | 255 | 125,634 | 1 FPS (1249 ms, CPU SwiftShader) | 0 / 0 |
| `grand_station_ticket_counter` | `390×844` | 49 | 11,064 | 9 FPS (108 ms, CPU SwiftShader) | 0 / 0 |
| `club_platform_train_3d` | `390×844` | 70 | 34,600 | 3 FPS (292 ms, CPU SwiftShader) | 0 / 0 |
| `train_carriage_interior_3d` | `390×844` | 109–113 | 19,560–19,608 | 4–5 FPS (220 ms, CPU SwiftShader) | 0 / 0 |

*Post-measurement optimization applied before final commit:* `london_eye_events` now drops to **12 capsules (~95 draw calls)** on `low` / software WebGL and `0.75` software DPR while keeping full **24 capsules** on `high` hardware GPUs (iPhone 14 Pro / desktop GPU).

---

## 3. Verified vs. Physical-Device Test Matrix

### Verified in Linux Cloud Environment
- Backend regression suite (`.venv/bin/pytest -v`): **16/16 PASSED** (0 backend lines modified).
- TypeScript static check (`npm run typecheck`): **PASS (0 errors)**.
- Expo SDK 58 dependency check (`npx expo install --check`): **PASS (`Dependencies are up to date`)**.
- Expo Doctor (`npx expo-doctor --verbose`): **19/20 PASS** (1 expected non-CNG notice because `mobile/ios/` and `mobile/android/` are committed).
- Native prebuild safety (`CI=1 npx expo prebuild --clean`): **PASS** — `AppDelegate.swift`, `SceneDelegate.swift`, `Info.plist`, `Podfile`, and `AndroidManifest.xml` reproduced with **0 diffs** against `restore-sdk58-pre3d`, while `ExpoGL` / `expo-gl` autolinked cleanly for both iOS & Android.
- Web production bundle (`npx expo export --platform web`): **PASS** — all 5 `.glb` models bundled into `mobile/dist/assets/3d/models/`.
- Live Desktop (`1280×800`) & Mobile (`390×844`) Browser Visual QA on `http://localhost:8000`: **PASS** — 0 console errors, 0 HTTP 4xx/5xx / `.glb` 404 errors, all 5 3D worlds + Day/Night toggle + mobile header layout + Founder uncropped ID previews verified.

### Physical-Device Verification Required on Your Hardware (Cannot Run in Linux VM)
- macOS CocoaPods `pod install --repo-update` & Xcode 27 native compilation for iPhone 14 Pro (iOS 27.2.1).
- Hardware 60 FPS frame-rate verification & gesture/haptic feel on physical iPhone 14 Pro (`expo-gl` Metal/GLES3).
- Windows `./gradlew.bat assembleRelease` APK build & mid-range Android phone hardware performance check.
- Physical iPhone/Android live camera ID capture & liveness selfie verification.
