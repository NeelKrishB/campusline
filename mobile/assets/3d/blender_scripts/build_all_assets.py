"""
CampusLine Master Blender 4.0 Asset Generator
Run with:
  blender --background --python mobile/assets/3d/blender_scripts/build_all_assets.py

Generates original Blender (.blend) source files in mobile/assets/3d/source/
and optimized binary glTF 2.0 (.glb) models in mobile/assets/3d/models/:
  1. attendant.glb          (Rigged Railway Ticket Counter Attendant + Idle / ReachTearHandOver)
  2. parachutist.glb        (Rigged Parachutist + Articulated Canopy + Connected Lines + Jump/Deploy/Descend/Land)
  3. passenger.glb          (Rigged Station & Carriage Commuter + Walk / WaitIdle / Seated)
  4. london_eye_capsule.glb (High-Detail Glass Observation Capsule + Interior Deck, Bench & Silhouettes)
  5. train_locomotive.glb   (High-Detail Express Train Carriage + Bogies, Doors, Windows, Roof Pantograph)
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from human_rig_lib import (
    clear_scene,
    make_pbr_mat,
    create_loft_mesh,
    create_uv_sphere,
    create_box,
    create_cylinder,
    assign_rigid_bone,
    assign_gradient_bones,
    build_base_humanoid,
    set_bone_rot,
    set_bone_loc,
    set_bone_scale,
    create_action_and_stash,
    export_blend_and_glb,
)

ASSETS_ROOT = os.path.dirname(SCRIPT_DIR)
SRC_DIR = os.path.join(ASSETS_ROOT, "source")
MODEL_DIR = os.path.join(ASSETS_ROOT, "models")
os.makedirs(SRC_DIR, exist_ok=True)
os.makedirs(MODEL_DIR, exist_ok=True)


# =============================================================================
# 1. GRAND STATION TICKET COUNTER ATTENDANT
# =============================================================================
def build_attendant():
    clear_scene()
    arm, mesh, J = build_base_humanoid(
        name_prefix="Attendant",
        skin_rgb=(0.76, 0.56, 0.43),
        hair_rgb=(0.09, 0.07, 0.06),
        jacket_rgb=(0.11, 0.17, 0.34),  # Grand Heritage Navy uniform
        shirt_rgb=(0.97, 0.95, 0.90),   # Crisp ivory collar shirt
        pants_rgb=(0.09, 0.12, 0.22),
        shoe_rgb=(0.12, 0.08, 0.06),
        accent_rgb=(0.88, 0.68, 0.22),  # Polished station brass
        hair_style="bun",
        with_station_cap=True,
        slender=True,
    )

    # Add a dedicated bone for the torn paper ticket held in the right hand!
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    tbone = eb.new("TicketStub")
    tbone.head = J["ha_R"] + Vector((0.0, -0.02, 0.0))
    tbone.tail = J["ha_R"] + Vector((0.0, -0.14, 0.0))
    tbone.parent = eb["Hand.R"]
    bpy.ops.object.mode_set(mode="OBJECT")

    # Sculpted crisp cream/gold perforated boarding ticket mesh bound to TicketStub bone
    paper_mat = make_pbr_mat("Attendant_TicketPaper", (0.98, 0.92, 0.72), roughness=0.78)
    gold_stripe = make_pbr_mat("Attendant_TicketGold", (0.85, 0.54, 0.12), roughness=0.42, metallic=0.35)
    ticket_body = create_box("TicketMesh", J["ha_R"] + Vector((0.0, -0.06, -0.01)), (0.095, 0.145, 0.004), bevel=0.001, mat=paper_mat)
    ticket_band = create_box("TicketBand", J["ha_R"] + Vector((0.0, -0.085, -0.0075)), (0.092, 0.028, 0.004), bevel=0.0005, mat=gold_stripe)
    assign_rigid_bone(ticket_body, "TicketStub")
    assign_rigid_bone(ticket_band, "TicketStub")

    bpy.ops.object.select_all(action="DESELECT")
    ticket_body.select_set(True)
    ticket_band.select_set(True)
    bpy.context.view_layer.objects.active = ticket_body
    bpy.ops.object.join()
    ticket_obj = bpy.context.active_object
    ticket_obj.name = "Attendant_Ticket"
    ticket_obj.parent = arm
    tmod = ticket_obj.modifiers.new(name="Armature", type="ARMATURE")
    tmod.object = arm

    # Action 1: Attentive Breathing Idle (0..90 frames @ 30fps = 3s loop)
    def anim_idle(a):
        for f, chest_x, head_z, arm_x in [
            (0, 0.0, 0.0, -18.0),
            (30, 2.5, 6.0, -22.0),
            (60, 0.5, -5.0, -17.0),
            (90, 0.0, 0.0, -18.0),
        ]:
            set_bone_rot(a, "Chest", chest_x, 0, 0, f)
            set_bone_rot(a, "Head", -2.0, 0, head_z, f)
            set_bone_rot(a, "UpperArm.L", arm_x, 0, 12.0, f)
            set_bone_rot(a, "Forearm.L", -48.0, 0, -15.0, f)
            set_bone_rot(a, "UpperArm.R", arm_x, 0, -12.0, f)
            set_bone_rot(a, "Forearm.R", -48.0, 0, 15.0, f)
            set_bone_scale(a, "TicketStub", (0.001, 0.001, 0.001), f)

    # Action 2: Reach -> Grip -> Tear Perforation -> Hand Ticket Toward Camera (0..54 frames = 1.8s)
    def anim_reach_tear_hand(a):
        # Frame 0: Ready behind counter
        set_bone_rot(a, "Spine", 0, 0, 0, 0)
        set_bone_rot(a, "Head", 0, 0, 0, 0)
        set_bone_rot(a, "UpperArm.R", -18, 0, -10, 0)
        set_bone_rot(a, "Forearm.R", -45, 0, 15, 0)
        set_bone_rot(a, "UpperArm.L", -18, 0, 10, 0)
        set_bone_rot(a, "Forearm.L", -45, 0, -15, 0)
        set_bone_scale(a, "TicketStub", (0.001, 0.001, 0.001), 0)

        # Frame 14: Lean slightly forward, both hands reach down to ticket bundle on counter
        set_bone_rot(a, "Spine", 11, 0, -5, 14)
        set_bone_rot(a, "Head", 14, 0, -8, 14)
        set_bone_rot(a, "UpperArm.R", -58, 0, 14, 14)
        set_bone_rot(a, "Forearm.R", -28, 0, 22, 14)
        set_bone_rot(a, "Hand.R", -12, 0, 0, 14)
        set_bone_rot(a, "UpperArm.L", -52, 0, -14, 14)
        set_bone_rot(a, "Forearm.L", -36, 0, -24, 14)
        set_bone_scale(a, "TicketStub", (0.001, 0.001, 0.001), 13)
        set_bone_scale(a, "TicketStub", (1.0, 1.0, 1.0), 15)

        # Frame 26: Crisp upward-right tear snap while left hand holds roll steady!
        set_bone_rot(a, "Spine", 6, 0, 4, 26)
        set_bone_rot(a, "Head", 4, 0, 2, 26)
        set_bone_rot(a, "UpperArm.R", -46, 0, -24, 26)
        set_bone_rot(a, "Forearm.R", -62, 0, 12, 26)
        set_bone_rot(a, "Hand.R", 18, 0, -14, 26)
        set_bone_rot(a, "UpperArm.L", -46, 0, -8, 26)
        set_bone_rot(a, "Forearm.L", -38, 0, -18, 26)
        set_bone_scale(a, "TicketStub", (1.08, 1.08, 1.08), 26)

        # Frame 42: Graceful full arm extension forward handing torn ticket to viewer!
        set_bone_rot(a, "Spine", 9, 0, 0, 42)
        set_bone_rot(a, "Head", -3, 0, 0, 42)
        set_bone_rot(a, "UpperArm.R", -84, 0, 8, 42)
        set_bone_rot(a, "Forearm.R", -12, 0, 8, 42)
        set_bone_rot(a, "Hand.R", 12, 0, 0, 42)
        set_bone_rot(a, "UpperArm.L", -20, 0, 14, 42)
        set_bone_rot(a, "Forearm.L", -52, 0, -12, 42)
        set_bone_scale(a, "TicketStub", (1.25, 1.25, 1.25), 42)

        # Frame 54: Hold presentation cleanly
        set_bone_rot(a, "Spine", 8, 0, 0, 54)
        set_bone_rot(a, "Head", -2, 0, 2, 54)
        set_bone_rot(a, "UpperArm.R", -82, 0, 8, 54)
        set_bone_rot(a, "Forearm.R", -14, 0, 8, 54)
        set_bone_rot(a, "Hand.R", 14, 0, 0, 54)
        set_bone_scale(a, "TicketStub", (1.25, 1.25, 1.25), 54)

    create_action_and_stash(arm, "Idle", anim_idle)
    create_action_and_stash(arm, "ReachTearHandOver", anim_reach_tear_hand)

    export_blend_and_glb(
        os.path.join(SRC_DIR, "attendant.blend"),
        os.path.join(MODEL_DIR, "attendant.glb"),
    )


# =============================================================================
# 2. TRAVEL PARACHUTIST WITH ARTICULATED CANOPY & CONNECTED SUSPENSION LINES
# =============================================================================
def build_parachutist():
    clear_scene()
    arm, mesh, J = build_base_humanoid(
        name_prefix="Parachutist",
        skin_rgb=(0.78, 0.58, 0.45),
        hair_rgb=(0.14, 0.09, 0.06),
        jacket_rgb=(0.72, 0.24, 0.14),  # Heritage terracotta/crimson flight bomber jacket
        shirt_rgb=(0.95, 0.92, 0.84),
        pants_rgb=(0.16, 0.21, 0.30),   # Slate expedition trousers
        shoe_rgb=(0.24, 0.14, 0.08),    # Leather boots
        accent_rgb=(0.92, 0.72, 0.22),
        hair_style="short_wavy",
        with_goggles=True,
        with_harness=True,
        slender=False,
    )

    # Extend Armature with CanopyRoot + Left/Right Wingtip bones (parented to Chest!)
    canopy_center_z = 3.55
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm.data.edit_bones
    c_root = eb.new("CanopyRoot")
    c_root.head = Vector((0, 0.05, 1.46))
    c_root.tail = Vector((0, 0.05, canopy_center_z))
    c_root.parent = eb["Chest"]

    c_left = eb.new("CanopyWing.L")
    c_left.head = Vector((0.35, 0.05, canopy_center_z))
    c_left.tail = Vector((1.55, 0.05, canopy_center_z - 0.32))
    c_left.parent = c_root

    c_right = eb.new("CanopyWing.R")
    c_right.head = Vector((-0.35, 0.05, canopy_center_z))
    c_right.tail = Vector((-1.55, 0.05, canopy_center_z - 0.32))
    c_right.parent = c_root
    bpy.ops.object.mode_set(mode="OBJECT")

    # Build curved 10-cell ram-air / heritage expedition parachute canopy (alternating ripstop panels)
    mat_gold = make_pbr_mat("Canopy_Gold", (0.94, 0.65, 0.14), roughness=0.48, specular=0.6)
    mat_ivory = make_pbr_mat("Canopy_Ivory", (0.97, 0.95, 0.89), roughness=0.52, specular=0.55)
    mat_azure = make_pbr_mat("Canopy_Azure", (0.06, 0.45, 0.76), roughness=0.48, specular=0.6)
    mat_line = make_pbr_mat("Canopy_Line", (0.85, 0.85, 0.88), roughness=0.6, metallic=0.1)

    canopy_pieces = []
    num_cells = 10
    span = 3.1
    chord = 1.18
    arch_r = 2.6

    skirt_anchors = []  # (point_world, bone_name)

    for ci in range(num_cells):
        u0 = -0.5 + ci / num_cells
        u1 = -0.5 + (ci + 1) / num_cells
        u_mid = 0.5 * (u0 + u1)
        mat = mat_gold if ci % 3 == 0 else (mat_ivory if ci % 3 == 1 else mat_azure)

        bm = bmesh.new()
        cell_mesh = bpy.data.meshes.new(f"CanopyCell_{ci}")
        cell_obj = bpy.data.objects.new(f"CanopyCell_{ci}", cell_mesh)
        bpy.context.collection.objects.link(cell_obj)

        # Build an inflated airfoil pillow cell (upper + lower surface)
        cols = 4
        rows = 6
        top_grid = []
        bot_grid = []
        for r in range(rows + 1):
            v_t = r / rows  # 0 = leading edge (-Y), 1 = trailing edge (+Y)
            y_pos = (v_t - 0.5) * chord
            airfoil_thick = math.sin(v_t * math.pi) * 0.17
            top_row = []
            bot_row = []
            for c in range(cols + 1):
                u = u0 + (u1 - u0) * (c / cols)
                angle = u * (span / arch_r)
                x_pos = math.sin(angle) * arch_r
                z_arch = canopy_center_z - (arch_r - math.cos(angle) * arch_r)
                cell_puff = math.sin((c / cols) * math.pi) * 0.045
                top_row.append(bm.verts.new(Vector((x_pos, y_pos, z_arch + airfoil_thick + cell_puff))))
                bot_row.append(bm.verts.new(Vector((x_pos, y_pos, z_arch - airfoil_thick * 0.25))))
            top_grid.append(top_row)
            bot_grid.append(bot_row)

        for r in range(rows):
            for c in range(cols):
                bm.faces.new((top_grid[r][c], top_grid[r][c + 1], top_grid[r + 1][c + 1], top_grid[r + 1][c]))
                bm.faces.new((bot_grid[r][c + 1], bot_grid[r][c], bot_grid[r + 1][c], bot_grid[r + 1][c + 1]))
        # Close rib sides
        for r in range(rows):
            bm.faces.new((top_grid[r][0], top_grid[r + 1][0], bot_grid[r + 1][0], bot_grid[r][0]))
            bm.faces.new((top_grid[r + 1][cols], top_grid[r][cols], bot_grid[r][cols], bot_grid[r + 1][cols]))

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(cell_mesh)
        bm.free()
        for p in cell_mesh.polygons:
            p.use_smooth = True
        cell_obj.data.materials.append(mat)

        bone_target = "CanopyWing.L" if u_mid > 0.12 else ("CanopyWing.R" if u_mid < -0.12 else "CanopyRoot")
        assign_rigid_bone(cell_obj, bone_target)
        canopy_pieces.append(cell_obj)

        # Record 2 attachment anchors on underside (front & back line) every 2nd rib
        if ci in (0, 2, 4, 5, 7, 9):
            angle = u_mid * (span / arch_r)
            ax = math.sin(angle) * arch_r
            az = canopy_center_z - (arch_r - math.cos(angle) * arch_r) - 0.03
            skirt_anchors.append((Vector((ax, -0.34, az)), bone_target))
            skirt_anchors.append((Vector((ax, 0.34, az)), bone_target))

    # Build 12 physical suspension lines smoothly skinned from Chest riser rings -> Canopy skirt!
    riser_L = Vector((0.12, 0.01, 1.44))
    riser_R = Vector((-0.12, 0.01, 1.44))
    for idx, (top_pt, canopy_bone) in enumerate(skirt_anchors):
        riser = riser_L if top_pt.x >= 0 else riser_R
        line_obj = create_cylinder(f"SuspLine_{idx}", riser, top_pt, 0.0055, 0.0045, segs=6, mat=mat_line)
        # Smooth skin weight gradient: bottom vertices stay 100% locked to Chest harness,
        # top vertices stay 100% locked to Canopy bone! Lines NEVER disconnect!
        assign_gradient_bones(line_obj, "Chest", canopy_bone, riser, top_pt)
        canopy_pieces.append(line_obj)

    # Join canopy + lines into one skinned object attached to Armature
    bpy.ops.object.select_all(action="DESELECT")
    for p in canopy_pieces:
        p.select_set(True)
    bpy.context.view_layer.objects.active = canopy_pieces[0]
    bpy.ops.object.join()
    canopy_obj = bpy.context.active_object
    canopy_obj.name = "Parachute_Canopy_And_Lines"
    canopy_obj.parent = arm
    cmod = canopy_obj.modifiers.new(name="Armature", type="ARMATURE")
    cmod.object = arm

    # --- Skeletal Animation Clips ---
    # 1. Jump (0..24 frames): leaps out of glass pod, arms spread, canopy stowed inside pack
    def anim_jump(a):
        for f, pitch, arm_z, leg_x in [(0, 12, 20, -25), (12, 48, 65, -45), (24, 58, 72, -32)]:
            set_bone_rot(a, "Hips", pitch, 0, 0, f)
            set_bone_rot(a, "UpperArm.L", -35, 0, arm_z, f)
            set_bone_rot(a, "UpperArm.R", -35, 0, -arm_z, f)
            set_bone_rot(a, "Forearm.L", -28, 0, 0, f)
            set_bone_rot(a, "Forearm.R", -28, 0, 0, f)
            set_bone_rot(a, "Thigh.L", leg_x, 0, 10, f)
            set_bone_rot(a, "Thigh.R", leg_x * 0.7, 0, -10, f)
            set_bone_rot(a, "Shin.L", 45, 0, 0, f)
            set_bone_rot(a, "Shin.R", 52, 0, 0, f)
            set_bone_scale(a, "CanopyRoot", (0.01, 0.01, 0.01), f)

    # 2. Deploy (0..24 frames): canopy inflates & blossoms overhead, jumper jerks upright grasping toggles!
    def anim_deploy(a):
        # Frame 0: freefall start
        set_bone_rot(a, "Hips", 55, 0, 0, 0)
        set_bone_scale(a, "CanopyRoot", (0.03, 0.03, 0.05), 0)
        set_bone_rot(a, "CanopyWing.L", 0, -35, 0, 0)
        set_bone_rot(a, "CanopyWing.R", 0, 35, 0, 0)
        set_bone_rot(a, "UpperArm.L", -50, 0, 50, 0)
        set_bone_rot(a, "UpperArm.R", -50, 0, -50, 0)

        # Frame 10: Canopy shoots upward and expands rapidly
        set_bone_rot(a, "Hips", 14, 0, 0, 10)
        set_bone_scale(a, "CanopyRoot", (0.72, 0.72, 0.92), 10)
        set_bone_rot(a, "CanopyWing.L", 0, -12, 0, 10)
        set_bone_rot(a, "CanopyWing.R", 0, 12, 0, 10)
        set_bone_rot(a, "UpperArm.L", -138, 0, 22, 10)
        set_bone_rot(a, "UpperArm.R", -138, 0, -22, 10)
        set_bone_rot(a, "Forearm.L", -35, 0, -18, 10)
        set_bone_rot(a, "Forearm.R", -35, 0, 18, 10)

        # Frame 24: Full buoyant canopy arch + hands on steering toggles
        set_bone_rot(a, "Hips", 4, 0, 0, 24)
        set_bone_scale(a, "CanopyRoot", (1.0, 1.0, 1.0), 24)
        set_bone_rot(a, "CanopyWing.L", 0, 0, 0, 24)
        set_bone_rot(a, "CanopyWing.R", 0, 0, 0, 24)
        set_bone_rot(a, "UpperArm.L", -148, 0, 14, 24)
        set_bone_rot(a, "UpperArm.R", -148, 0, -14, 24)
        set_bone_rot(a, "Forearm.L", -28, 0, -20, 24)
        set_bone_rot(a, "Forearm.R", -28, 0, 20, 24)
        set_bone_rot(a, "Thigh.L", -14, 0, 5, 24)
        set_bone_rot(a, "Thigh.R", -8, 0, -5, 24)
        set_bone_rot(a, "Shin.L", 22, 0, 0, 24)
        set_bone_rot(a, "Shin.R", 16, 0, 0, 24)

    # 3. Descend (0..60 frames loop): gentle aerodynamic sway & leg pendulum
    def anim_descend(a):
        for f, sway, l_leg, r_leg, wing in [
            (0, -6, -12, -6, 3),
            (30, 6, -6, -14, -3),
            (60, -6, -12, -6, 3),
        ]:
            set_bone_rot(a, "Hips", 4, sway, 0, f)
            set_bone_rot(a, "CanopyRoot", -2, -sway * 0.4, 0, f)
            set_bone_rot(a, "CanopyWing.L", 0, wing, 0, f)
            set_bone_rot(a, "CanopyWing.R", 0, wing, 0, f)
            set_bone_scale(a, "CanopyRoot", (1.0, 1.0, 1.0), f)
            set_bone_rot(a, "UpperArm.L", -148, 0, 14, f)
            set_bone_rot(a, "UpperArm.R", -148, 0, -14, f)
            set_bone_rot(a, "Forearm.L", -28, 0, -20, f)
            set_bone_rot(a, "Forearm.R", -28, 0, 20, f)
            set_bone_rot(a, "Thigh.L", l_leg, 0, 4, f)
            set_bone_rot(a, "Thigh.R", r_leg, 0, -4, f)
            set_bone_rot(a, "Shin.L", 18, 0, 0, f)
            set_bone_rot(a, "Shin.R", 18, 0, 0, f)

    # 4. Land (0..30 frames): athletic knee-bend landing & canopy settling behind
    def anim_land(a):
        # Frame 0: Touchdown crouch
        set_bone_loc(a, "Hips", (0, 0, -0.22), 0)
        set_bone_rot(a, "Hips", 14, 0, 0, 0)
        set_bone_rot(a, "Thigh.L", -52, 0, 6, 0)
        set_bone_rot(a, "Thigh.R", -48, 0, -6, 0)
        set_bone_rot(a, "Shin.L", 68, 0, 0, 0)
        set_bone_rot(a, "Shin.R", 64, 0, 0, 0)
        set_bone_rot(a, "UpperArm.L", -70, 0, 24, 0)
        set_bone_rot(a, "UpperArm.R", -70, 0, -24, 0)
        set_bone_rot(a, "CanopyRoot", 24, 0, 0, 0)
        set_bone_scale(a, "CanopyRoot", (0.92, 0.92, 0.92), 0)

        # Frame 18: Stand tall triumphantly, arms out presenting confirmation
        set_bone_loc(a, "Hips", (0, 0, 0.0), 18)
        set_bone_rot(a, "Hips", 0, 0, 0, 18)
        set_bone_rot(a, "Thigh.L", 0, 0, 3, 18)
        set_bone_rot(a, "Thigh.R", 0, 0, -3, 18)
        set_bone_rot(a, "Shin.L", 0, 0, 0, 18)
        set_bone_rot(a, "Shin.R", 0, 0, 0, 18)
        set_bone_rot(a, "UpperArm.L", -58, 0, 16, 18)
        set_bone_rot(a, "UpperArm.R", -58, 0, -16, 18)
        set_bone_rot(a, "Forearm.L", -35, 0, -12, 18)
        set_bone_rot(a, "Forearm.R", -35, 0, 12, 18)
        set_bone_rot(a, "CanopyRoot", 62, 0, 0, 18)
        set_bone_scale(a, "CanopyRoot", (0.55, 0.45, 0.55), 18)

        # Frame 30: Hold upright confident stance
        set_bone_loc(a, "Hips", (0, 0, 0.0), 30)
        set_bone_rot(a, "CanopyRoot", 78, 0, 0, 30)
        set_bone_scale(a, "CanopyRoot", (0.42, 0.30, 0.42), 30)

    create_action_and_stash(arm, "Jump", anim_jump)
    create_action_and_stash(arm, "Deploy", anim_deploy)
    create_action_and_stash(arm, "Descend", anim_descend)
    create_action_and_stash(arm, "Land", anim_land)

    export_blend_and_glb(
        os.path.join(SRC_DIR, "parachutist.blend"),
        os.path.join(MODEL_DIR, "parachutist.glb"),
    )


# =============================================================================
# 3. STATION PLATFORM & CARRIAGE COMMUTER PASSENGER
# =============================================================================
def build_passenger():
    clear_scene()
    arm, mesh, J = build_base_humanoid(
        name_prefix="Passenger",
        skin_rgb=(0.74, 0.55, 0.42),
        hair_rgb=(0.11, 0.08, 0.06),
        jacket_rgb=(0.24, 0.34, 0.46),  # Tailored commuter coat
        shirt_rgb=(0.92, 0.90, 0.85),
        pants_rgb=(0.18, 0.19, 0.22),
        shoe_rgb=(0.18, 0.11, 0.08),
        accent_rgb=(0.76, 0.62, 0.28),
        hair_style="short_wavy",
        with_satchel=True,
        slender=False,
    )

    # Action 1: Natural Walk Cycle (0..36 frames = 1.2s loop)
    def anim_walk(a):
        steps = [
            (0, 24, -24, 8, 22, -20, 20, 0.02),
            (9, 0, 0, 18, 12, 0, 0, -0.02),
            (18, -24, 24, 22, 8, 20, -20, 0.02),
            (27, 0, 0, 12, 18, 0, 0, -0.02),
            (36, 24, -24, 8, 22, -20, 20, 0.02),
        ]
        for f, tl, tr, sl, sr, al, ar, bob in steps:
            set_bone_loc(a, "Hips", (0, 0, bob), f)
            set_bone_rot(a, "Thigh.L", tl, 0, 0, f)
            set_bone_rot(a, "Thigh.R", tr, 0, 0, f)
            set_bone_rot(a, "Shin.L", sl, 0, 0, f)
            set_bone_rot(a, "Shin.R", sr, 0, 0, f)
            set_bone_rot(a, "UpperArm.L", al, 0, 4, f)
            set_bone_rot(a, "UpperArm.R", ar, 0, -4, f)
            set_bone_rot(a, "Forearm.L", -18, 0, 0, f)
            set_bone_rot(a, "Forearm.R", -18, 0, 0, f)

    # Action 2: Platform Waiting Idle (looking down tracks & checking watch)
    def anim_wait(a):
        for f, hz, arm_r in [(0, -10, -14), (45, 16, -42), (90, -10, -14)]:
            set_bone_rot(a, "Head", 0, 0, hz, f)
            set_bone_rot(a, "UpperArm.R", arm_r, 0, -8, f)
            set_bone_rot(a, "Forearm.R", -55 if arm_r < -20 else -20, 0, 18, f)
            set_bone_rot(a, "UpperArm.L", -8, 0, 6, f)
            set_bone_rot(a, "Forearm.L", -15, 0, 0, f)

    # Action 3: Seated Carriage Posture (gentle train sway)
    def anim_seated(a):
        for f, sway in [(0, -2.5), (30, 2.5), (60, -2.5)]:
            set_bone_loc(a, "Hips", (0, 0, -0.36), f)
            set_bone_rot(a, "Spine", 4, sway, 0, f)
            set_bone_rot(a, "Head", 3, -sway, 8, f)
            set_bone_rot(a, "Thigh.L", -88, 0, 4, f)
            set_bone_rot(a, "Thigh.R", -88, 0, -4, f)
            set_bone_rot(a, "Shin.L", 86, 0, 0, f)
            set_bone_rot(a, "Shin.R", 86, 0, 0, f)
            set_bone_rot(a, "UpperArm.L", -28, 0, 8, f)
            set_bone_rot(a, "UpperArm.R", -28, 0, -8, f)
            set_bone_rot(a, "Forearm.L", -56, 0, -12, f)
            set_bone_rot(a, "Forearm.R", -56, 0, 12, f)

    create_action_and_stash(arm, "Walk", anim_walk)
    create_action_and_stash(arm, "WaitIdle", anim_wait)
    create_action_and_stash(arm, "Seated", anim_seated)

    export_blend_and_glb(
        os.path.join(SRC_DIR, "passenger.blend"),
        os.path.join(MODEL_DIR, "passenger.glb"),
    )


# =============================================================================
# 4. LONDON EYE GLASS PASSENGER CAPSULE
# =============================================================================
def build_london_eye_capsule():
    clear_scene()
    glass_mat = make_pbr_mat("Capsule_Glass", (0.76, 0.90, 0.98), roughness=0.06, metallic=0.08, specular=0.95, alpha=0.36, coat=1.0)
    steel_mat = make_pbr_mat("Capsule_Steel", (0.86, 0.88, 0.91), roughness=0.22, metallic=0.88)
    dark_steel = make_pbr_mat("Capsule_DarkSteel", (0.18, 0.21, 0.26), roughness=0.35, metallic=0.80)
    deck_mat = make_pbr_mat("Capsule_TeakDeck", (0.38, 0.27, 0.19), roughness=0.62)
    bench_mat = make_pbr_mat("Capsule_Bench", (0.24, 0.16, 0.12), roughness=0.45)
    sil_mat = make_pbr_mat("Capsule_Silhouette", (0.14, 0.18, 0.26), roughness=0.72)
    glow_mat = make_pbr_mat("Capsule_CeilingGlow", (0.98, 0.94, 0.82), roughness=0.2, emission=(1.0, 0.92, 0.72), emission_strength=1.4)

    # Outer ovoid glass hull (axis along X = length 2.2m, Y = depth 1.35m, Z = height 1.35m)
    hull = create_uv_sphere("GlassHull", Vector((0, 0, 0)), (1.12, 0.68, 0.66), mat=glass_mat, segs=32, rings=18)

    # Structural white/silver steel circular mounting rings at both ends (like real London Eye pods!)
    for sx in (-0.82, 0.82):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.52,
            minor_radius=0.055,
            major_segments=28,
            minor_segments=10,
            location=(sx, 0, 0),
            rotation=(0, math.pi / 2, 0),
        )
        ring = bpy.context.active_object
        ring.name = f"SteelRing_{sx:+.2f}"
        for p in ring.data.polygons:
            p.use_smooth = True
        ring.data.materials.append(steel_mat)

    # Structural glass rib mullions along hull
    for ang_deg in (-55, -20, 20, 55):
        ang = math.radians(ang_deg)
        y_off = math.sin(ang) * 0.67
        z_off = math.cos(ang) * 0.65
        create_cylinder(f"Rib_{ang_deg}", Vector((-0.82, y_off * 0.78, z_off * 0.78)), Vector((0.82, y_off * 0.78, z_off * 0.78)), 0.016, 0.016, segs=8, mat=steel_mat)

    # Underbody HVAC & stabilizer cradle + spindle yoke attaching to outer rim
    create_box("UnderbodyCradle", Vector((0, 0, -0.64)), (1.58, 0.62, 0.14), bevel=0.03, mat=steel_mat)
    create_cylinder("SpindleLeft", Vector((-0.84, 0, -0.66)), Vector((-0.84, 0, -0.84)), 0.06, 0.05, segs=12, mat=dark_steel)
    create_cylinder("SpindleRight", Vector((0.84, 0, -0.66)), Vector((0.84, 0, -0.84)), 0.06, 0.05, segs=12, mat=dark_steel)

    # Interior floor deck, curved central leather bench, warm overhead LED light bar
    create_box("InteriorFloor", Vector((0, 0, -0.44)), (1.68, 0.92, 0.06), bevel=0.015, mat=deck_mat)
    create_box("CenterBench", Vector((0, 0, -0.26)), (0.98, 0.30, 0.18), bevel=0.04, mat=bench_mat)
    create_box("CeilingStrip", Vector((0, 0, 0.56)), (1.10, 0.14, 0.03), bevel=0.01, mat=glow_mat)

    # 3 subtle passenger silhouettes standing/seated inside the glass capsule for lived-in realism
    for idx, (px, py, pz, standing) in enumerate([
        (-0.36, 0.22, -0.14, True),
        (0.08, -0.02, -0.14, False),
        (0.42, -0.20, -0.14, True),
    ]):
        h_body = 0.42 if standing else 0.30
        create_cylinder(f"SilTorso_{idx}", Vector((px, py, pz - 0.18)), Vector((px, py, pz - 0.18 + h_body)), 0.085, 0.075, segs=10, mat=sil_mat)
        create_uv_sphere(f"SilHead_{idx}", Vector((px, py, pz - 0.12 + h_body)), (0.068, 0.068, 0.078), mat=sil_mat, segs=10, rings=8)

    # Merge static multi-material sub-meshes into 1 optimized mesh to slash GPU draw calls!
    bpy.ops.object.select_all(action="DESELECT")
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.join()
    bpy.context.active_object.name = "LondonEyeCapsule_Optimized"

    export_blend_and_glb(
        os.path.join(SRC_DIR, "london_eye_capsule.blend"),
        os.path.join(MODEL_DIR, "london_eye_capsule.glb"),
    )


# =============================================================================
# 5. EXPRESS RAILWAY TRAIN LOCOMOTIVE / CARRIAGE
# =============================================================================
def build_train_locomotive():
    clear_scene()
    body_mat = make_pbr_mat("Train_NavyBody", (0.08, 0.16, 0.30), roughness=0.26, metallic=0.68, coat=0.75)
    roof_mat = make_pbr_mat("Train_RoofSilver", (0.52, 0.56, 0.62), roughness=0.34, metallic=0.78)
    gold_mat = make_pbr_mat("Train_ChampagneGold", (0.88, 0.68, 0.22), roughness=0.22, metallic=0.90)
    glass_mat = make_pbr_mat("Train_TintedGlass", (0.06, 0.12, 0.18), roughness=0.06, metallic=0.25, coat=1.0)
    steel_mat = make_pbr_mat("Train_BogieSteel", (0.20, 0.22, 0.25), roughness=0.42, metallic=0.86)
    wheel_mat = make_pbr_mat("Train_SteelWheel", (0.64, 0.66, 0.70), roughness=0.24, metallic=0.92)
    headlamp_mat = make_pbr_mat("Train_Headlamp", (1.0, 0.96, 0.84), roughness=0.1, emission=(1.0, 0.93, 0.74), emission_strength=3.5)
    door_strip_mat = make_pbr_mat("Train_DoorAmber", (0.98, 0.72, 0.12), roughness=0.25, emission=(0.98, 0.68, 0.12), emission_strength=1.2)
    interior_glow = make_pbr_mat("Train_InteriorGlow", (0.98, 0.88, 0.66), roughness=0.4, emission=(0.98, 0.84, 0.58), emission_strength=0.9)

    # Express train carriage oriented along Y axis (length 11.4m, width 2.85m, height 3.45m, rails at Z=0)
    # Main sculpted aluminum body shell
    create_box("CarriageBody", Vector((0, 0, 2.02)), (2.82, 10.6, 2.48), bevel=0.14, mat=body_mat)
    # Tapered aerodynamic nose cone at +Y end
    nose_rings = [
        (Vector((0, 5.15, 2.02)), 1.38, 1.22, 0.0),
        (Vector((0, 5.75, 1.88)), 1.26, 1.05, 0.0),
        (Vector((0, 6.28, 1.62)), 0.98, 0.76, 0.0),
        (Vector((0, 6.62, 1.34)), 0.56, 0.42, 0.0),
    ]
    # Note: nose loft along Y by building along Z then rotating -90 deg X
    nose = create_loft_mesh(
        "AeroNose",
        [
            (Vector((0, 0.0, 0.0)), 1.38, 1.18, 0.0),
            (Vector((0, 0.12, 0.58)), 1.24, 1.00, 0.0),
            (Vector((0, 0.34, 1.12)), 0.95, 0.72, 0.0),
            (Vector((0, 0.56, 1.48)), 0.52, 0.38, 0.0),
        ],
        segments=20,
        mat=body_mat,
        subsurf=1,
    )
    nose.rotation_euler = (-math.pi / 2, 0, 0)
    nose.location = Vector((0, 5.12, 2.02))

    # Brushed roof fairing + HVAC pods + diamond pantograph
    create_box("RoofCap", Vector((0, -0.1, 3.30)), (2.42, 10.2, 0.34), bevel=0.14, mat=roof_mat)
    for hy in (-2.8, 2.2):
        create_box(f"RoofHVAC_{hy:+.1f}", Vector((0, hy, 3.52)), (1.58, 2.1, 0.24), bevel=0.05, mat=steel_mat)
    # Pantograph frame
    create_cylinder("PantoArm1", Vector((-0.4, -0.6, 3.50)), Vector((-0.4, 0.2, 4.02)), 0.025, 0.025, segs=8, mat=steel_mat)
    create_cylinder("PantoArm2", Vector((0.4, -0.6, 3.50)), Vector((0.4, 0.2, 4.02)), 0.025, 0.025, segs=8, mat=steel_mat)
    create_box("PantoCollector", Vector((0, 0.2, 4.06)), (1.42, 0.16, 0.05), bevel=0.01, mat=gold_mat)

    # Metallic champagne-gold livery stripe along both sides
    for sx in (-1.42, 1.42):
        create_box(f"GoldLivery_{sx:+.1f}", Vector((sx, 0.0, 1.56)), (0.04, 10.5, 0.18), bevel=0.01, mat=gold_mat)
        # Warm glowing interior band visible inside windows
        create_box(f"InteriorGlow_{sx:+.1f}", Vector((sx * 0.94, 0.0, 2.28)), (0.06, 9.2, 0.92), bevel=0.0, mat=interior_glow)

        # Panoramic tinted glass passenger windows (6 per side)
        for wy in (-3.9, -2.3, -0.7, 0.9, 2.5, 4.1):
            create_box(f"Window_{sx:+.1f}_{wy:+.1f}", Vector((sx * 0.995, wy, 2.34)), (0.05, 1.24, 0.88), bevel=0.025, mat=glass_mat)

        # Recessed double sliding boarding doors + illuminated amber door edge
        for dy in (-4.75, 3.32):
            create_box(f"DoorFrame_{sx:+.1f}_{dy:+.1f}", Vector((sx * 1.002, dy, 1.88)), (0.04, 1.12, 1.98), bevel=0.015, mat=roof_mat)
            create_box(f"DoorGlass_{sx:+.1f}_{dy:+.1f}", Vector((sx * 1.012, dy, 2.28)), (0.03, 0.72, 0.82), bevel=0.015, mat=glass_mat)
            create_box(f"DoorThreshold_{sx:+.1f}_{dy:+.1f}", Vector((sx * 1.015, dy, 0.92)), (0.06, 1.14, 0.07), bevel=0.01, mat=door_strip_mat)

    # Cab windshield + glowing LED twin headlamps
    create_box("CabWindshield", Vector((0, 5.92, 2.24)), (1.96, 0.42, 0.78), rot_euler=(-0.55, 0, 0), bevel=0.04, mat=glass_mat)
    for hx in (-0.68, 0.68):
        create_uv_sphere(f"Headlamp_{hx:+.1f}", Vector((hx, 6.46, 1.48)), (0.14, 0.08, 0.10), mat=headlamp_mat, segs=12, rings=8)

    # Underbody equipment skirt & twin detailed steel bogies with 4 flanged wheels each!
    create_box("UnderbodySkirt", Vector((0, 0, 0.78)), (2.52, 8.8, 0.42), bevel=0.05, mat=steel_mat)
    for by in (-3.6, 3.6):
        create_box(f"BogieFrame_{by:+.1f}", Vector((0, by, 0.56)), (2.06, 2.35, 0.32), bevel=0.04, mat=steel_mat)
        for ay in (-0.82, 0.82):
            create_cylinder(f"Axle_{by:+.1f}_{ay:+.1f}", Vector((-1.15, by + ay, 0.42)), Vector((1.15, by + ay, 0.42)), 0.08, 0.08, segs=10, mat=steel_mat)
            for wx in (-0.76, 0.76):
                create_cylinder(f"Wheel_{by:+.1f}_{ay:+.1f}_{wx:+.1f}", Vector((wx - 0.07, by + ay, 0.42)), Vector((wx + 0.07, by + ay, 0.42)), 0.42, 0.42, segs=20, mat=wheel_mat)

    # Rear flexible vestibule gangway
    create_box("Gangway", Vector((0, -5.52, 1.98)), (2.06, 0.56, 2.18), bevel=0.06, mat=steel_mat)

    # Merge static multi-material sub-meshes into 1 optimized mesh for low draw-call 60fps rendering!
    bpy.ops.object.select_all(action="DESELECT")
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    for o in mesh_objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.join()
    bpy.context.active_object.name = "ExpressTrain_Optimized"

    export_blend_and_glb(
        os.path.join(SRC_DIR, "train_locomotive.blend"),
        os.path.join(MODEL_DIR, "train_locomotive.glb"),
    )


if __name__ == "__main__":
    print("=== Building CampusLine Original 3D Assets in Blender 4.0 ===")
    build_attendant()
    build_parachutist()
    build_passenger()
    build_london_eye_capsule()
    build_train_locomotive()
    print("=== All 5 .blend and .glb assets generated successfully! ===")
