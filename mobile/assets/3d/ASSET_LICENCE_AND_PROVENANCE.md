# CampusLine 3D Assets — Licence & Provenance

All 3D models, rigs, animations, and Blender source files in `mobile/assets/3d/` are **100% original creations authored specifically for CampusLine** using repeatable headless Blender 4.0.2 Python (`bpy` / `bmesh`) modeling and rigging scripts.

## Licence
- **Copyright:** Original CampusLine project assets created for Neel & Sruthi's hackathon submission.
- **Licence:** MIT License (compatible with commercial, academic, and open-source redistribution).
- **Third-Party Scraped / Stock Assets:** **None.** Zero copyrighted assets, zero AI-pasted 2D character sprites, and zero external paid marketplace models were used.

## Asset Inventory & Provenance

| Model (`.glb`) | Blender Source (`.blend`) | Generator Script | Rigged Bones / Animations | Description |
|---|---|---|---|---|
| `models/attendant.glb` | `source/attendant.blend` | `blender_scripts/build_all_assets.py` + `human_rig_lib.py` | Full Humanoid Armature + `TicketStub` bone · Clips: `Idle`, `ReachTearHandOver` | Railway Ticket Counter Attendant with sculpted face, hair bun, station cap, navy/brass uniform, 5-digit hands, and perforated ticket stub |
| `models/parachutist.glb` | `source/parachutist.blend` | `blender_scripts/build_all_assets.py` + `human_rig_lib.py` | Full Humanoid Armature + `CanopyRoot`, `CanopyWing.L/R` · Clips: `Jump`, `Deploy`, `Descend`, `Land` | Travel adventurer with aviator goggles, bomber jacket, safety harness, articulated 10-cell ripstop canopy, and 12 skinned suspension lines locked between harness risers and canopy skirt |
| `models/passenger.glb` | `source/passenger.blend` | `blender_scripts/build_all_assets.py` + `human_rig_lib.py` | Full Humanoid Armature · Clips: `Walk`, `WaitIdle`, `Seated` | Commuter traveler with tailored coat, leather messenger satchel, sculpted face, and 5-digit hands for station platforms and train carriages |
| `models/london_eye_capsule.glb` | `source/london_eye_capsule.blend` | `blender_scripts/build_all_assets.py` | Static multi-material PBR assembly | Elliptical glass observation pod with dual steel stabilizer rings, mounting spindles, interior teak deck, central bench, ceiling LED bar, and subtle passenger silhouettes |
| `models/train_locomotive.glb` | `source/train_locomotive.blend` | `blender_scripts/build_all_assets.py` | Static multi-material PBR assembly | Modern British/European express train carriage with aerodynamic nose, navy/champagne-gold metallic livery, tinted glass windows, double sliding doors, roof HVAC & pantograph, and twin bogies with flanged steel wheels |

## Tooling Disclosure
- Authored with **Blender 4.0.2** (`bpy` / `bmesh` / Principled BSDF / glTF 2.0 binary exporter) running headlessly in Linux.
- *(Note: No external Tripo 3D MCP service was connected in this build environment; all assets were authored deterministically in Blender 4.0.2 so every `.blend` and `.glb` can be regenerated cleanly at any time via `blender --background --python mobile/assets/3d/blender_scripts/build_all_assets.py`.)*
