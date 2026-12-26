# CampusLine 3D Visual Overhaul — Phase 1 Baseline & Architecture Audit

- **Feature Branch:** `feature/campusline-3d-visual-overhaul`
- **Restore Point Tag:** `restore-sdk58-pre3d` (exact Expo SDK 58 + iOS 27 `UIScene` working commit on `main`)
- **SDK 52 Archive Tag:** `backup-sdk52` / branch `backup/sdk52`
- **Backend Protection Rule:** **ZERO** modifications to `backend/` (FastAPI, 49 PostgreSQL tables, Alembic migrations, auth, RBAC, Razorpay, WebSockets, encrypted ID vault, workers).

---

## 1. Baseline Verification Snapshot (Pre-3D Overhaul)

- **Expo SDK:** `58.1.5` | **React Native:** `0.88.2` | **React:** `19.3.0` | **TypeScript:** `~6.0.3`
- **iOS 27 Scene Lifecycle:** Verified (`AppDelegate.swift` conforms to `ExpoAppDelegate, ExpoReactNativeFactoryProvider`; `SceneDelegate.swift` subclasses `ExpoAppSceneDelegate`; `Info.plist` contains `UIApplicationSceneManifest`).
- **TypeScript (`npm run typecheck`):** PASS (0 errors)
- **Backend E2E Suite (`.venv/bin/pytest -v`):** 16/16 PASS
- **PostgreSQL Data Model:** 49 SQLAlchemy models preserved untouched.

---

## 2. Recorded Mobile API & TypeScript Contracts (Must Remain Identical)

### Client Helpers (`mobile/src/api/client.ts`)
- `loadSavedApiUrl()`, `saveApiUrl(url)`, `getApiBaseUrl()`, `getWsBaseUrl()`
- `storeTokens(access, refresh)`, `getAccessToken()`, `getRefreshToken()`, `clearTokens()`
- `cacheWalletTickets(tickets)`, `loadCachedWalletTickets()`
- `apiRequest<T>(path, { method, body, auth, retryOn401 })`
- `formatCollegeTime(isoString, timeZone, mode)`, `formatRupees(paise)`

### Core Exported TypeScript Interfaces
- `AppTheme` (`mobile/src/theme/ThemeContext.tsx`)
- `UserSummary` (`mobile/src/context/AuthContext.tsx`)
- `PaymentOrderPayload` (`mobile/src/components/RazorpayCheckoutModal.tsx`)

### Backend Router Groups (Untouched)
- `/api/auth/*`, `/api/verification/*`, `/api/founder/*`, `/api/clubs/*`, `/api/events/*`, `/api/fests/*`, `/api/forums/*`, `/ws/forums/{forum_id}`, `/api/chats/*`, `/ws/chats/{conv_id}`, `/api/safety/*`, `/api/wallet/tickets`, `/api/calendar`, `/api/profiles/*`, `/api/notifications/*`, `/api/teammates/*`, `/api/sheets/*`.

---

## 3. Existing Visual & Performance Bottleneck Audit

| Component | Current Implementation | Bottleneck / Visual Gap | 3D Overhaul Target |
|---|---|---|---|
| `EventsFerrisWheelScreen.tsx` + `CityRiverBackdrop.tsx` + `FrontFerrisWheelArt.tsx` | Flat SVG wheel + `animVal.addListener` calling `setWheelPos(value)` every tick | **60 React re-renders/sec during wheel drag/momentum**; flat 2D rim & skyline | Full 3D London Eye + Thames + Westminster + Big Ben + bridges + boats in WebGL/Three.js; ref-driven 60 FPS loop with zero React re-renders during drag; Blender-authored `london_eye_capsule.glb`; camera transition to front view on empty state |
| `ParachuteBookingOverlay.tsx` | 2D SVG jumper + `Animated.Value` | Flat 2D shapes | 3D sequence with Blender-authored rigged `parachutist.glb` (sculpted human + harness + articulated canopy + 16 suspension lines + Jump/Deploy/Descend/Land clips), dynamic camera descent over 3D Thames/city, 3D folding ticket into Wallet |
| `TicketCounterArt.tsx` + `ClubsTicketCounterScreen.tsx` | Static SVG booth + 2D counter lady | Flat 2D silhouette | 3D Grand Station Ticket Office (marble/wood counter, brass grille, ticket stacks, clock, departure board) + Blender-authored rigged `attendant.glb` (Idle, Reach, Tear, HandOver clips) |
| `PlatformTrainTopView.tsx` | Top-down 2D SVG boxes | Flat rectangles | 3D Express Train (`train_locomotive.glb`) + physical rails/sleepers/ballast + stone platform + safety line + benches + clock + rigged `passenger.glb` commuters; 30/70 layout with interactive Forums & Events tiles |
| `TrainCarriageArt.tsx` + `TrainChatModal.tsx` | 2D SVG mahogany wall + flat paper plane | Flat window boxes | 3D Carriage Interior (seats, framed reflective windows with moving outside landscape, overhead luggage racks, grab handles, route map, warm lighting, seated `passenger.glb` commuters, 3D folded paper aeroplane flying out the window on confirmed send) |
| Remaining 10 screens | Flat card surfaces | Uneven visual depth | Cohesive travel-lounge elevation, architectural headers, tactile boarding-pass depth, consistent Day/Night palette |

---

## 4. 3D Graphics Architecture Decision (Expo SDK 58 + RN 0.88 + React 19.3 + Web)

Evaluated candidates:
1. **`expo-three@8.0.0`** — Rejected. Pulls stale `three: ^0.166.0`, `expo-asset-utils@~3.0.0`, and `@expo/browser-polyfill@^1.0.1`, causing peer-dependency friction with Expo SDK 58 / React Native 0.88.
2. **`@react-three/fiber@9.8.2`** — Rejected as primary runtime. Adds React 19 reconciler overhead on RN 0.88 Fabric and complicates zero-re-render 60 FPS frame loops and explicit GPU disposal across Web + Native.
3. **Selected Architecture: `expo-gl@58.0.4` + `expo-asset@58.x` + `expo-file-system@58.x` + `three` (direct WebGLRenderer + `GLTFLoader` + `AnimationMixer` + `PMREMGenerator` + `InstancedMesh`)**:
   - **Single shared 3D scene & asset layer** across iOS 27 (`expo-gl` Metal/GLES3), Android (`expo-gl` GLES3), Desktop Web, and Mobile Web (HTML5 `<canvas>` WebGL2).
   - **Zero React re-renders per frame:** Gesture/scroll/state values flow via mutable refs into a controlled `requestAnimationFrame` loop.
   - **Lifecycle & GPU safety:** Automatic pause when screen/tab is inactive or backgrounded (`AppState` / `visibilitychange`), explicit geometry/material/texture disposal, pixel-ratio capping, instanced rendering, LOD switching, and graceful simplified fallback if WebGL is unavailable.
   - **Native safety:** Only adds official SDK 58 `expo-gl` (zero custom native Objective-C/Swift modifications; iOS 27 `SceneDelegate.swift` + `AppDelegate.swift` + `Info.plist` preserved identically).
   - **3D Asset Authoring:** Blender 4.0.2 headless Python (`bpy`) scripts in `mobile/assets/3d/blender_scripts/` generating original `.blend` source files (`mobile/assets/3d/source/`) and optimized binary `.glb` models (`mobile/assets/3d/models/`) with embedded PBR materials, rigged armatures, and skeletal animation clips.
