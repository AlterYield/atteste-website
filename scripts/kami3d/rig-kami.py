# Kami v2: rig and animate the generated Kami mesh, from nothing but this script.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python scripts/kami3d/rig-kami.py -- <repo-root> [checks-dir]
#
# Input:  scripts/kami3d/source/kami-meshy.glb  (Meshy 7 image-to-3D, textured, 30k tris, made
#         on Higgsfield from the three-quarter view of the kami-films turnaround; job
#         5bb0c245-2c6e-4fcc-88aa-ad763ba907b8). Never edited by hand.
# Output: assets/kami/kami.v2.glb (+ kami-poster.webp). Run gltfpack afterwards (README).
#
# v1 (build-kami.py) modelled Kami from primitives and read as clay. v2 keeps the real
# painted texture and does only what generation can't: a rig. The signature is the eyes,
# so each eye turret is found from the texture itself (white eyeball + dark pupil), gets
# its own bone, and swivels independently: one eye on you, one eye on the fake.
#
# Weights are computed here (smooth distance blends per region), not by Blender's heat
# weighting, which fails on non-manifold generated meshes. Blender coords: Kami faces -Y,
# up is +Z; glTF export turns that into facing +Z toward model-viewer's camera.
import bpy, sys, os, math
import numpy as np
from mathutils import Vector, Matrix

ROOT = sys.argv[sys.argv.index("--") + 1]
CHECKS = sys.argv[sys.argv.index("--") + 2] if len(sys.argv) > sys.argv.index("--") + 2 else None
SRC = os.path.join(ROOT, "scripts/kami3d/source/kami-meshy.glb")
OUT = os.path.join(ROOT, "assets/kami")
FPS = 30

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS
bpy.ops.import_scene.gltf(filepath=SRC)
mesh = [o for o in scene.objects if o.type == "MESH"][0]
for o in list(scene.objects):
    if o is not mesh and o.type != "MESH":
        bpy.data.objects.remove(o)
mesh.parent = None
bpy.context.view_layer.objects.active = mesh
mesh.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
mesh.name = mesh.data.name = "KamiMesh"
me = mesh.data

# ---------------------------------------------------------------- read the texture per vertex
img = [i for i in bpy.data.images if i.size[0] > 0][0]
W, H = img.size
px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)
co = np.array([v.co[:] for v in me.vertices])
uv = np.zeros((len(co), 2))
uvl = me.uv_layers[0].data
for lp in me.loops:
    uv[lp.vertex_index] = uvl[lp.index].uv[:]
col = px[np.clip((uv[:, 1] * H).astype(int), 0, H - 1), np.clip((uv[:, 0] * W).astype(int), 0, W - 1), :3]
cmax, cmin = col.max(1), col.min(1)
sat = (cmax - cmin) / np.maximum(cmax, 1e-4)
white = (cmax > 0.8) & (sat < 0.12)
navy = (col[:, 2] > col[:, 0] * 1.3) & (cmax < 0.35)

zmin, zmax = co[:, 2].min(), co[:, 2].max()
ymin, ymax = co[:, 1].min(), co[:, 1].max()


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- landmarks
head_zone = (co[:, 1] < -0.3) & (co[:, 2] > -0.05) & (co[:, 2] < 0.62)
EYES = {}
for side, name in ((1, "eye.L"), (-1, "eye.R")):  # Kami's own left is +X (it faces -Y)
    sel = white & head_zone & (np.sign(co[:, 0]) == side) & (np.abs(co[:, 0]) > 0.12)
    pts = co[sel]
    c = np.median(pts, axis=0)
    d = np.linalg.norm(pts - c, axis=1)
    pts = pts[d < np.percentile(d, 85)]           # drop stray white specks
    c = pts.mean(0)
    r = float(np.percentile(np.linalg.norm(pts - c, axis=1), 90))
    head_c = np.array([0.0, c[1] + 0.05, c[2]])
    inward = (head_c - c) / np.linalg.norm(head_c - c)
    pivot = c + inward * r * 0.55                  # the turret's pivot sits inside the eyeball
    EYES[name] = dict(c=c, r=r, pivot=pivot, side=side)
    print("EYE", name, "centre", c.round(3), "r", round(r, 3), "pivot", pivot.round(3), "n", len(pts))

NECK = np.array([0.0, -0.28, 0.20])
TAIL = np.array([0.0, 0.42, -0.15])
JAW = np.array([0.0, -0.55, 0.12])                 # hinge behind the mouth corners

# ---------------------------------------------------------------- weights (one column per bone)
BONES = ["root", "body", "head", "jaw", "eye.L", "eye.R", "tail"]
Wt = {b: np.zeros(len(co)) for b in BONES}

# head: everything ahead of the neck and above the shoulders, blended over a band
w_head = smooth((NECK[1] + 0.06 - co[:, 1]) / 0.16) * smooth((co[:, 2] - (-0.2)) / 0.2)
# jaw: the lower snout, below the mouth line and ahead of the hinge
w_jaw = w_head * smooth((JAW[1] - co[:, 1]) / 0.12) * smooth((JAW[2] - co[:, 2]) / 0.06) * (co[:, 2] > -0.12)
# eyes: the whole turret, never the beret
for name, e in EYES.items():
    d = np.linalg.norm(co - e["c"], axis=1)
    w = smooth((e["r"] * 1.55 - d) / (e["r"] * 0.45))
    w *= (np.sign(co[:, 0]) == e["side"]) * (~navy)
    Wt[name] = w
w_eyes = np.clip(Wt["eye.L"] + Wt["eye.R"], 0, 1)
w_jaw *= (1 - w_eyes)
# no leg bones: a generated leg is not separate geometry, and rotating it tears the skin.
# tail: behind the hips (the curl, the brush in it)
w_tail = smooth((co[:, 1] - TAIL[1]) / 0.15) * smooth((co[:, 2] - (zmin + 0.22)) / 0.12)  # not the back feet
Wt["tail"] = w_tail
Wt["jaw"] = w_jaw
print("JAW verts", int((w_jaw > 0.5).sum()), "zrange", co[w_jaw > 0.5, 2].min().round(3) if (w_jaw > 0.5).any() else None, co[w_jaw > 0.5, 2].max().round(3) if (w_jaw > 0.5).any() else None)
Wt["head"] = w_head * (1 - w_eyes) * (1 - w_jaw)
rest = 1 - np.clip(Wt["head"] + Wt["jaw"] + w_eyes + Wt["tail"], 0, 1)
Wt["body"] = np.clip(rest, 0, 1)
tot = sum(Wt.values())
for b in BONES:
    Wt[b] = Wt[b] / np.maximum(tot, 1e-6)

for b in BONES:
    vg = mesh.vertex_groups.new(name=b)
    idx = np.nonzero(Wt[b] > 0.002)[0]
    for i in idx:
        vg.add([int(i)], float(Wt[b][i]), "REPLACE")

# ---------------------------------------------------------------- armature (every bone +Z, no roll)
amd = bpy.data.armatures.new("KamiRig")
arm = bpy.data.objects.new("Kami", amd)
scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
HEADS = {
    "root": (None, (0, 0, zmin)),
    "body": ("root", (0, 0.05, -0.15)),
    "head": ("body", tuple(NECK)),
    "jaw": ("head", tuple(JAW)),
    "eye.L": ("head", tuple(EYES["eye.L"]["pivot"])),
    "eye.R": ("head", tuple(EYES["eye.R"]["pivot"])),
    "tail": ("body", tuple(TAIL)),
}
for n, (p, h) in HEADS.items():
    eb = amd.edit_bones.new(n)
    eb.head = h
    eb.tail = (h[0], h[1], h[2] + 0.1)
    eb.roll = 0
for n, (p, _) in HEADS.items():
    if p:
        amd.edit_bones[n].parent = amd.edit_bones[p]
bpy.ops.object.mode_set(mode="OBJECT")
mesh.parent = arm
mod = mesh.modifiers.new("rig", "ARMATURE")
mod.object = arm

# ---------------------------------------------------------------- clips
# Bones point +Z, so local axes are world X, Z, -Y: pose(r=(x, y, z) in WORLD degrees).
def pose(frame, **bones):
    for key, spec in bones.items():
        pb = arm.pose.bones[key.replace("_L", ".L").replace("_R", ".R")]
        pb.rotation_mode = "XYZ"
        rx, ry, rz = [math.radians(v) for v in spec.get("r", (0, 0, 0))]
        lx, ly, lz = spec.get("l", (0, 0, 0))
        sx, sy, sz = spec.get("s", (1, 1, 1))
        pb.rotation_euler = (rx, rz, -ry)
        pb.location = (lx, lz, -ly)
        pb.scale = (sx, sz, sy)
        for path in ("rotation_euler", "location", "scale"):
            pb.keyframe_insert(path, frame=frame)


REST = {b.replace(".", "_"): {} for b in BONES}


def k(frame, **over):
    pose(frame, **{**REST, **over})


def clip(name):
    arm.animation_data_create()
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data.action = act


def sway(t, L, a):
    return a * math.sin(2 * math.pi * t / L)


def look(yaw, pitch, blink=1.0):
    """Turret rotation: yaw around world Z (left/right), pitch around world X (up/down).
    Blink squashes the turret along its own up axis."""
    return dict(r=(pitch, 0, yaw), s=(1, 1, blink))


# idle, 4 s: breathe, tail drift; eye.R (the near one) stays on you, eye.L roams to "the fake" and back,
# with a blink on each eye at different times.
L = 120
clip("idle")
roam = [(0, 0, 0), (20, -28, 10), (34, -28, 10), (46, 12, -14), (62, 12, -14), (76, -8, 16), (92, -8, 16), (108, 0, 0), (120, 0, 0)]
def interp(seq, f):
    for (f0, y0, p0), (f1, y1, p1) in zip(seq, seq[1:]):
        if f0 <= f <= f1:
            u = (f - f0) / max(f1 - f0, 1)
            u = u * u * (3 - 2 * u)
            return y0 + (y1 - y0) * u, p0 + (p1 - p0) * u
    return seq[-1][1], seq[-1][2]
blinkL = {40: 1, 43: 0.12, 46: 1}
blinkR = {84: 1, 87: 0.12, 90: 1}
for f in sorted(set(list(range(0, L + 1, 4)) + list(blinkL) + list(blinkR))):
    yaw, pit = interp(roam, f)
    k(f, body=dict(s=(1 + sway(f, L, 0.012), 1, 1 + sway(f, L, 0.018)), l=(0, 0, sway(f, L, 0.006))),
      head=dict(r=(sway(f + 15, L, 2.0), 0, sway(f, L, 3.0))),
      tail=dict(r=(sway(f + 30, L, 4), 0, sway(f, L, 5))),
      eye_R=look(sway(f, L, 3), 0, blinkL.get(f, 1)),
      eye_L=look(-yaw, pit, blinkR.get(f, 1)))

# wave, 2.4 s: hello with the brush. The tail lifts and flicks the brush side to side,
# a little hop, head tilt, both eyes snap to you.
L = 72
clip("wave")
for f in range(0, L + 1, 3):
    u = f / L
    env = smooth(np.array(min(u, 1 - u) * 5)).item()
    flick = math.sin(u * math.pi * 6)
    hop = max(0.0, math.sin(u * math.pi * 2)) * 0.03
    k(f, body=dict(l=(0, 0, hop * env), r=(-2 * env, 0, 0)),
      head=dict(r=(-5 * env, 10 * env, 4 * flick * env)),
      tail=dict(r=(-14 * env, 6 * flick * env, 16 * flick * env)),
      eye_L=look(-6 * env, -3 * env), eye_R=look(6 * env, -3 * env))

# listen, 3 s: lean in, head tilt, both eyes on you, a slow blink
L = 90
clip("listen")
for f in range(0, L + 1, 6):
    b = 0.15 if f == 54 else 1
    k(f, body=dict(r=(-3, 0, 0)),
      head=dict(r=(-6 + sway(f, L, 1.5), 9 + sway(f + 20, L, 2), 0)),
      tail=dict(r=(sway(f, L, 3), 0, sway(f + 30, L, 3))),
      eye_L=look(-5, -3, b), eye_R=look(5, -3, b))

# think, 3 s: eyes roll in opposite directions, head tilts the other way
L = 90
clip("think")
for f in range(0, L + 1, 5):
    u = f / L
    env = smooth(np.array(min(u, 1 - u) * 6)).item()
    a = 2 * math.pi * u * 1.5
    k(f, head=dict(r=(4 * env, -8 * env, 4 * env)),
      eye_L=look(20 * math.cos(a) * env, 12 * math.sin(a) * env),
      eye_R=look(-12 * math.cos(a + 1.2) * env, -9 * math.sin(a + 1.2) * env),
      tail=dict(r=(0, 0, 6 * math.sin(a) * env)))

# talk, 1.6 s: uneven jaw (an even sine reads as chewing), small head bob, eyes on you
L = 48
clip("talk")
openings = [0.0, 0.8, 0.3, 1.0, 0.5, 0.9, 0.15, 0.7, 0.35, 1.0, 0.45, 0.7, 0.0]
for i, m in enumerate(openings):
    f = round(i * L / (len(openings) - 1))
    k(f, jaw=dict(r=(18 * m, 0, 0)),
      head=dict(r=(-3 * m + sway(f, L, 1.5), sway(f, L, 2), 0)),
      body=dict(s=(1, 1, 1 + 0.01 * m)),
      eye_L=look(-4, -2), eye_R=look(4, -2))

# ---------------------------------------------------------------- export
arm.animation_data.action = None
for pb in arm.pose.bones:
    pb.rotation_euler = (0, 0, 0); pb.location = (0, 0, 0); pb.scale = (1, 1, 1)
# smaller texture for the web: 1024 px is plenty at 140-300 px on screen
img.scale(1024, 1024)
os.makedirs(OUT, exist_ok=True)
bpy.ops.object.select_all(action="DESELECT")
mesh.select_set(True); arm.select_set(True)
raw = os.path.join(OUT, "kami.v2.raw.glb")
bpy.ops.export_scene.gltf(
    filepath=raw, export_format="GLB", use_selection=True,
    export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
    export_frame_step=2, export_def_bones=False, export_optimize_animation_size=True,
    export_skins=True, export_morph=False, export_cameras=False, export_lights=False,
    export_tangents=False, export_apply=False, export_yup=True,
    export_image_format="WEBP", export_image_quality=82)
print("EXPORTED", raw, os.path.getsize(raw))

# ---------------------------------------------------------------- poster + checks
def setup_render():
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 70
    scene.collection.objects.link(cam)
    scene.camera = cam
    w = bpy.data.worlds.new("w"); w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.95, 0.93, 0.9, 1)
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.45
    scene.world = w
    for name, loc, power, size in (("key", (-2.4, -3.2, 3.2), 420, 2.0), ("fill", (3.0, -2.6, 1.0), 140, 3.0), ("rim", (0.6, 3.0, 2.6), 260, 1.6)):
        d = bpy.data.lights.new(name, "AREA"); d.energy, d.size = power, size
        o = bpy.data.objects.new(name, d); o.location = loc; scene.collection.objects.link(o)
        o.rotation_euler = (Vector((0, 0, 0)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    scene.render.film_transparent = True
    return cam


cam = setup_render()
def shoot(path, az=-32, el=8, dist=4.4, res=640):
    a, e = math.radians(az), math.radians(el)
    target = Vector((0, -0.05, 0.0))
    cam.location = target + Vector((dist * math.sin(a) * math.cos(e), -dist * math.cos(a) * math.cos(e), dist * math.sin(e)))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.resolution_x = scene.render.resolution_y = res
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)

arm.animation_data.action = bpy.data.actions["idle"]
scene.frame_set(0)
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.quality = 90
shoot(os.path.join(OUT, "kami-poster.webp"))

if CHECKS:
    os.makedirs(CHECKS, exist_ok=True)
    scene.render.image_settings.file_format = "PNG"
    scene.cycles.samples = 24
    for clipname, frames in (("idle", (0, 30, 56, 88)), ("wave", (20, 36)), ("think", (25, 60)), ("talk", (8, 20)), ("listen", (30,))):
        arm.animation_data.action = bpy.data.actions[clipname]
        for f in frames:
            scene.frame_set(f)
            shoot(os.path.join(CHECKS, f"{clipname}-{f}.png"), res=512)
    arm.animation_data.action = bpy.data.actions["idle"]
    scene.frame_set(56)
    shoot(os.path.join(CHECKS, "idle-56-front.png"), az=0, el=4, res=420)
print("KAMI_V2_DONE")
