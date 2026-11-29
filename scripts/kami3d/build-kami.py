# Build Kami, the Attesté chameleon, from nothing but this script.
#   /Applications/Blender.app/Contents/MacOS/Blender -b --python scripts/kami3d/build-kami.py -- <repo-root> [checks-dir]
# Writes assets/kami/kami.v1.glb and assets/kami/kami-poster.webp. With a checks-dir it also renders
# one still per clip there (for eyeballing, never committed).
# Never hand-edit the GLB: change this file and rebuild. Recipe: scripts/kami3d/README.md.
#
# No image textures: the paint-swirl skin is a vertex-colour attribute (COLOR_0) plus a little
# impasto relief in the geometry. All bones point +Z with no roll, so pose() speaks in world axes
# (bone local X=X, Y=Z, Z=-Y). Kami faces -Y, which is +Z (toward the default camera) after export.
import bpy, bmesh, sys, math, os
from mathutils import Vector, Quaternion, noise
from mathutils.bvhtree import BVHTree

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ROOT = ARGS[0]
CHECKS = ARGS[1] if len(ARGS) > 1 else None
OUT = os.path.join(ROOT, "assets/kami")
FPS = 30
OFFSET = Vector((0.05, 0.0, -0.32))  # design space has the frame top at z=0; this centres the model


def srgb(h, a=1.0):
    r, g, b = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    f = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (f(r), f(g), f(b), a)


def material(name, hex_, metal=0.0, rough=0.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = srgb(hex_)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    return m


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = FPS

# the skin: base colour comes straight from the "Col" colour attribute, so the exporter writes COLOR_0
skin = bpy.data.materials.new("K_Skin")
skin.use_nodes = True
bsdf = skin.node_tree.nodes["Principled BSDF"]
bsdf.inputs["Roughness"].default_value = 0.58
vc = skin.node_tree.nodes.new("ShaderNodeVertexColor")
vc.layer_name = "Col"
skin.node_tree.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])

MATS = {
    "skin": skin,
    "white": material("K_EyeWhite", "#F6F1E7", 0.0, 0.25),
    "iris": material("K_Iris", "#7A5634", 0.0, 0.3),
    "ink": material("K_Ink", "#0E0F14", 0.0, 0.15),
    "glint": material("K_Glint", "#FFFFFF", 0.0, 0.2),
    "navy": material("K_Beret", "#1A1A2E", 0.0, 0.82),
    "badge": material("K_Badge", "#C9A96E", 0.85, 0.32),
    "cord": material("K_Cord", "#C9A96E", 0.25, 0.55),
    "card": material("K_Card", "#F4EEE2", 0.0, 0.5),
    "gold": material("K_Gilt", "#CFA352", 1.0, 0.32),
    "canvas": material("K_Canvas", "#F1E9DA", 0.0, 0.8),
    "mouth": material("K_Mouth", "#4A1820", 0.0, 0.5),
    "tongue": material("K_Tongue", "#E27A86", 0.0, 0.45),
    "wood": material("K_Handle", "#B0472E", 0.0, 0.35),
    "steel": material("K_Ferrule", "#CFC8BC", 1.0, 0.28),
    "bristle": material("K_Bristle", "#D8B27A", 0.0, 0.6),
    "paint": material("K_Paint", "#2F5FD0", 0.0, 0.25),
}
PARTS = []  # (object, bone)

# ---------------------------------------------------------------- the paint-swirl skin
CREAM = srgb("#F3E9D2")
PALETTE = [srgb(h) for h in ("#F5C431", "#2456C8", "#D93A2F", "#3FA34D", "#F08DB0",
                              "#F5C431", "#5FA8E6", "#F3E6CC", "#4A7FDC", "#7CC45A")]


def paint(p):
    """Bands from a twice domain-warped noise field: reads as swirled oil brushstrokes. Each band holds a flat
    colour in its core and blends half-way into its neighbour at the edge, so the colour is continuous from
    vertex to vertex (no hard jump inside one face, which reads as pixel blocks at small sizes)."""
    q = p * 2.3
    q2 = q + noise.noise_vector(q * 0.7) * 1.6           # big swirl
    q3 = q2 + noise.noise_vector(q2 * 1.8 + Vector((5.1, 2.3, 7.7))) * 0.45  # brush wobble
    # contour lines of a warped field read as marbled, dragged strokes
    t = noise.noise(q3) * 5.5 + (q3.x + q3.z) * 0.6
    band = math.floor(t)
    shuffle = int(math.floor((noise.noise(q * 0.6 + Vector((3, 1, 4))) + 1) * 2.5))
    idx = (band * 3 + shuffle) % len(PALETTE)
    frac = t - band
    c = PALETTE[idx]
    edge = 0.22
    if frac > 1 - edge or frac < edge:
        nb = band + 1 if frac > 0.5 else band - 1
        n_ = PALETTE[(nb * 3 + shuffle) % len(PALETTE)]
        u = (frac - (1 - edge)) / edge if frac > 0.5 else (edge - frac) / edge
        m = 0.5 * u * u * (3 - 2 * u)  # reaches 50/50 exactly at the boundary from both sides
        c = tuple(a * (1 - m) + b * m for a, b in zip(c, n_))
    return tuple(a * 0.94 + b * 0.06 for a, b in zip(c, CREAM)), frac


def finish(bm, name, mat, bone, smooth=True, impasto=0.0):
    bm.normal_update()
    col = bm.verts.layers.float_color.new("Col") if mat == "skin" else None
    for v in bm.verts:
        if col:
            c, frac = paint(v.co)
            shade = 0.9 + 0.12 * frac  # each stroke a little lighter toward its edge
            v[col] = (c[0] * shade, c[1] * shade, c[2] * shade, 1.0)
            if impasto:
                v.co += v.normal * impasto * (frac - 0.5)
        v.co += OFFSET
    me = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    me.materials.append(MATS[mat])
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    PARTS.append((ob, bone))
    return ob


def rounded_box(name, half, r, cuts, mat, bone, center=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
    h = Vector(half)
    bend = lambda t: math.copysign(1 - (1 - abs(t)) ** 1.6, t)  # crowd verts into the rounded edges
    for v in bm.verts:
        p = Vector((bend(v.co.x) * h.x, bend(v.co.y) * h.y, bend(v.co.z) * h.z))
        q = Vector([max(-(h[i] - r), min(h[i] - r, p[i])) for i in range(3)])
        d = p - q
        n = d.normalized() if d.length > 1e-6 else Vector((0, 0, 1))
        v.co = q + n * r + Vector(center)
    return finish(bm, name, mat, bone)


def ellipsoid_bm(radius, center, seg, rings, rot=None, shape=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    for v in bm.verts:
        c = v.co.copy()
        if shape:
            c = shape(c)
        c = Vector((c.x * radius[0], c.y * radius[1], c.z * radius[2]))
        if rot:
            c.rotate(rot)
        v.co = c + Vector(center)
    return bm


def ellipsoid(name, radius, center, mat, bone, seg=20, rings=14, rot=None, shape=None, impasto=0.0):
    return finish(ellipsoid_bm(radius, center, seg, rings, rot, shape), name, mat, bone, impasto=impasto)


def spline(pts):
    P = [Vector(p) for p in pts]

    def at(t):
        n = len(P) - 1
        i = min(int(t * n), n - 1)
        u = t * n - i
        a, b, c, d = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, n)]
        return 0.5 * ((2 * b) + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3)
    return at


def lerp_list(vals, t):
    n = len(vals) - 1
    i = min(int(t * n), n - 1)
    u = t * n - i
    return vals[i] * (1 - u) + vals[i + 1] * u


def loft(name, pts, rw, rh, mat, bone, seg=12, samples=16, up=(0, 0, 1), crest=None, impasto=0.0, smooth_pts=True):
    """Sweep an ellipse (half-width rw, half-height rh, both lists along the path) through points."""
    at = spline(pts) if smooth_pts else None
    if not smooth_pts:
        P = [Vector(p) for p in pts]
        at = lambda t: P[min(int(round(t * (len(P) - 1))), len(P) - 1)]
    bm = bmesh.new()
    rings = []
    upv = Vector(up).normalized()
    for k in range(samples + 1):
        t = k / samples
        c = at(t)
        tan = (at(min(t + 0.01, 1)) - at(max(t - 0.01, 0))).normalized()
        x = tan.cross(upv).normalized()
        y = tan.cross(x).normalized()
        w, h = lerp_list(rw, t), lerp_list(rh, t)
        ring = []
        for s in range(seg):
            a = 2 * math.pi * s / seg
            off = x * math.cos(a) * w + y * math.sin(a) * h
            if crest:
                off += -y * crest(t) * max(0.0, -math.sin(a)) ** 6
            ring.append(bm.verts.new(c + off))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for s in range(seg):
            bm.faces.new((a[s], a[(s + 1) % seg], b[(s + 1) % seg], b[s]))
    # rounded end caps: pull a centre vert out a little so ends read as clay, not cut pipe
    for ring, sign, t in ((rings[0], -1, 0.0), (rings[-1], 1, 1.0)):
        tan = (at(min(t + 0.01, 1)) - at(max(t - 0.01, 0))).normalized()
        cen = sum((v.co for v in ring), Vector()) / len(ring) + tan * sign * min(lerp_list(rw, t), lerp_list(rh, t)) * 0.6
        cv = bm.verts.new(cen)
        for s in range(seg):
            f = (ring[s], ring[(s + 1) % seg], cv) if sign < 0 else (ring[(s + 1) % seg], ring[s], cv)
            bm.faces.new(f)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return finish(bm, name, mat, bone, impasto=impasto)


def torus(name, R, r, center, axis, mat, bone, seg=20, rseg=8):
    bm = bmesh.new()
    q = Vector((0, 0, 1)).rotation_difference(Vector(axis))
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        c = Vector((math.cos(a), math.sin(a), 0))
        rings.append([bm.verts.new(q @ (c * R + (c * math.cos(b) + Vector((0, 0, 1)) * math.sin(b)) * r) + Vector(center))
                      for b in [2 * math.pi * j / rseg for j in range(rseg)]])
    for i in range(seg):
        a, b = rings[i], rings[(i + 1) % seg]
        for j in range(rseg):
            bm.faces.new((a[j], b[j], b[(j + 1) % rseg], a[(j + 1) % rseg]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return finish(bm, name, mat, bone)


def cylinder(name, r1, r2, depth, center, axis, mat, bone, seg=16, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=depth)
    q = Vector((0, 0, 1)).rotation_difference(Vector(axis))
    for v in bm.verts:
        v.co = q @ v.co + Vector(center)
    return finish(bm, name, mat, bone, smooth=smooth)


# ================================================================= the gilt frame (design z=0 is its top)
FW = 0.24       # moulding width
X0, X1 = -0.30, 0.54   # a short corner piece: the rail runs from the corner (X0) just past the front feet
ZB = -0.36      # the stile stops here
for nm, (lo, hi) in (("rail", ((X0, -0.09, -FW), (X1, 0.12, 0.0))), ("stile", ((X0, -0.09, ZB), (X0 + FW, 0.12, 0.0)))):
    c = [(lo[i] + hi[i]) / 2 for i in range(3)]
    h = [(hi[i] - lo[i]) / 2 for i in range(3)]
    rounded_box(f"frame_{nm}", h, 0.025, 2, "gold", "ground", c)
# the front mouldings: an outer bead, a stepped cove and an inner lip, on both rail and stile
rounded_box("rail_step", ((X1 - X0) / 2 - 0.02, 0.03, 0.05), 0.022, 2, "gold", "ground", ((X0 + X1) / 2 + 0.02, -0.105, -0.12))
rounded_box("stile_step", (0.05, 0.03, (-ZB) / 2 - 0.02), 0.022, 2, "gold", "ground", (X0 + 0.12, -0.105, ZB / 2 - 0.02))
loft("rail_bead", [(X0 + 0.01, -0.1, -0.035), (X1, -0.1, -0.035)], [0.035, 0.035], [0.035, 0.035], "gold", "ground", 10, 2)
loft("stile_bead", [(X0 + 0.035, -0.1, -0.01), (X0 + 0.035, -0.1, ZB + 0.01)], [0.035, 0.035], [0.035, 0.035], "gold", "ground", 10, 2, up=(1, 0, 0))
loft("rail_lip", [(X0 + FW - 0.02, -0.095, -0.215), (X1 - 0.01, -0.095, -0.215)], [0.02, 0.02], [0.02, 0.02], "gold", "ground", 8, 2)
loft("stile_lip", [(X0 + FW - 0.025, -0.095, -0.215), (X0 + FW - 0.025, -0.095, ZB + 0.01)], [0.02, 0.02], [0.02, 0.02], "gold", "ground", 8, 2, up=(1, 0, 0))
# a small carved cartouche on the corner: two scrolls and a shell
def scallop(c):  # a fan shell: radial ribs, flat back
    a = math.atan2(c.z, c.x)
    k = 1 + 0.16 * abs(math.cos(4.5 * a))
    return Vector((c.x * k, c.y * (0.5 if c.y > 0 else 1.0), c.z * k))


ellipsoid("shell", (0.08, 0.035, 0.065), (X0 + 0.12, -0.13, -0.12), "gold", "ground", 20, 7, shape=scallop)
for s in (-1, 1):
    torus(f"scroll{s}", 0.03, 0.011, (X0 + 0.12 + s * 0.075, -0.13, -0.095), (0, 1, 0), "gold", "ground", 12, 6)
# the right end is closed with an end moulding: a capping block, a bead round its face and a rosette
rounded_box("end_cap", (0.032, 0.13, FW / 2 + 0.014), 0.02, 2, "gold", "ground", (X1 + 0.012, 0.005, -FW / 2))
loft("end_bead", [(X1 + 0.03, -0.12, 0.0), (X1 + 0.03, -0.12, -FW)], [0.026, 0.026], [0.026, 0.026], "gold", "ground", 8, 2, up=(1, 0, 0))
torus("end_rosette", 0.03, 0.012, (X1 - 0.07, -0.14, -0.12), (0, 1, 0), "gold", "ground", 12, 6)
ellipsoid("end_boss", (0.022, 0.016, 0.022), (X1 - 0.07, -0.145, -0.12), "gold", "ground", 10, 6)
rounded_box("canvas", ((X1 - X0 - FW) / 2, 0.02, (-ZB - FW) / 2), 0.01, 1, "canvas", "ground",
            ((X0 + FW + X1) / 2, 0.02, (ZB - FW) / 2))

# ================================================================= the chameleon
# body: laterally flattened, a dorsal crest, running along X; tail toward -X, head toward +X
BODY_PTS = [(-0.33, 0, 0.31), (-0.18, 0, 0.35), (0.0, 0, 0.385), (0.16, 0, 0.40), (0.30, 0, 0.45)]
loft("body", BODY_PTS, [0.12, 0.165, 0.18, 0.165, 0.12], [0.14, 0.19, 0.205, 0.19, 0.14], "skin", "body",
     seg=26, samples=30, crest=lambda t: 0.035 * math.sin(math.pi * min(1, t * 1.2)), impasto=0.010)
at_body = spline(BODY_PTS)
for i in range(8):  # crest bumps along the spine
    t = 0.12 + i * 0.1
    c = at_body(t)
    hgt = lerp_list([0.14, 0.19, 0.205, 0.19, 0.14], t) + 0.035 * math.sin(math.pi * min(1, t * 1.2))
    ellipsoid(f"crest{i}", (0.026, 0.02, 0.03), (c.x, 0, c.z + hgt - 0.004), "skin", "body", 6, 5)

# head: big and round, snout toward the viewer (-Y), casque rising at the back
H = Vector((0.48, -0.06, 0.64))


def head_shape(c):
    x, y, z = c.x, c.y, c.z
    if y < 0:
        y *= 1.0 + 0.22 * (-y)
        z -= 0.10 * (-y) ** 2
    if z > 0 and y > -0.2:
        z += 0.28 * z * z * (y + 0.2)  # casque
    x *= 1.0 - 0.10 * max(0.0, -y) ** 2
    return Vector((x, y, z))


hbm = ellipsoid_bm((0.27, 0.25, 0.225), H, 40, 28, shape=head_shape)
head_tree = BVHTree.FromBMesh(hbm)
finish(hbm, "head", "skin", "head", impasto=0.008)
ellipsoid("jowl", (0.19, 0.18, 0.09), H + Vector((0, -0.04, -0.15)), "skin", "head", 20, 10)


def on_head(x, z, lift=0.004):
    hit, n, _, _ = head_tree.ray_cast(Vector((x, -2.0, z)), Vector((0, 1, 0)))
    return hit + n * lift, n


# eyes: turret cups of skin around a big white eyeball, iris, pupil and glint; each its own bone
EYE_R = 0.12
EYES = {}
for bone, sx in (("eye.R", -1), ("eye.L", 1)):  # anatomical sides: Kami's right eye is on the viewer's left
    c = H + Vector((sx * 0.20, -0.075, 0.085))
    d = Vector((sx * 0.62, -0.76, 0.18)).normalized()
    q = Vector((0, 0, 1)).rotation_difference(d)
    EYES[bone] = (c, d)
    cup = ellipsoid_bm((1, 1, 1), (0, 0, 0), 22, 16)
    for v in [v for v in cup.verts if v.co.z > 0.62]:
        cup.verts.remove(v)
    for v in cup.verts:
        z = v.co.z
        v.co = Vector((v.co.x * (1.0 + 0.25 * max(0, -z)), v.co.y * (1.0 + 0.25 * max(0, -z)), z * (1.6 if z < 0 else 1.0))) * (EYE_R * 1.08)
        v.co.rotate(q)
        v.co += c
    finish(cup, f"turret_{bone}", "skin", bone)
    rim_r = EYE_R * 1.08 * math.sqrt(1 - 0.62 ** 2)
    torus(f"lid_{bone}", rim_r, 0.022, c + d * (EYE_R * 1.08 * 0.62), d, "skin", bone, 18, 6)
    ellipsoid(f"ball_{bone}", (EYE_R, EYE_R, EYE_R), c, "white", bone, 14, 10)
    ellipsoid(f"iris_{bone}", (0.06, 0.06, 0.014), c + d * (EYE_R * 0.9), "iris", bone, 14, 6, rot=q)
    ellipsoid(f"pupil_{bone}", (0.034, 0.034, 0.011), c + d * (EYE_R * 0.965), "ink", bone, 12, 6, rot=q)
    upv = (Vector((0, 0, 1)) - d * d.z).normalized()
    side = d.cross(upv).normalized()
    ellipsoid(f"glint_{bone}", (0.011, 0.011, 0.005), c + d * (EYE_R * 1.03) + upv * 0.021 - side * 0.016, "glint", bone, 8, 6, rot=q)

# mouth: a wide smile wrapped onto the snout, and a separate open mouth (closed at rest)
MZ = H.z - 0.085
smile_pts = []
for i in range(11):
    u = -1 + 2 * i / 10
    p, _ = on_head(H.x + u * 0.19, MZ + 0.05 * u * u, 0.003)
    smile_pts.append(p)
loft("smile", smile_pts, [0.009, 0.015, 0.016, 0.015, 0.009], [0.009, 0.015, 0.016, 0.015, 0.009], "ink", "smile", 8, 16, up=(0, -1, 0))
MOUTH, mn = on_head(H.x, MZ - 0.012, -0.004)
mq = Vector((0, 0, 1)).rotation_difference(mn)
ellipsoid("mouth", (0.12, 0.08, 0.03), MOUTH, "mouth", "mouth", 14, 8, rot=mq)
ellipsoid("tongue", (0.06, 0.035, 0.02), MOUTH + Vector((0, -0.012, -0.03)), "tongue", "mouth", 10, 6, rot=mq)

# beret: a soft navy disc tilted toward the snout side, with its little stalk
BERET = H + Vector((-0.02, 0.03, 0.23))
btilt = Quaternion((0, 1, 0), math.radians(16)) @ Quaternion((1, 0, 0), math.radians(-6))
ellipsoid("beret", (0.24, 0.23, 0.08), BERET, "navy", "beret", 18, 9, rot=btilt,
          shape=lambda c: Vector((c.x * (1 + 0.06 * c.z), c.y * (1 + 0.06 * c.z), c.z * (0.35 if c.z < 0 else 1.0))))
torus("beret_band", 0.185, 0.024, BERET + btilt @ Vector((0, 0, -0.03)), btilt @ Vector((0, 0, 1)), "navy", "beret", 18, 5)
cylinder("beret_stalk", 0.016, 0.01, 0.06, BERET + btilt @ Vector((0, 0, 0.095)), btilt @ Vector((0, 0, 1)), "navy", "beret", 8)

# front legs: Kami's right leg is the near one (-Y); it does the waving
LEGS = {
    "front.R": [(0.15, -0.10, 0.38), (0.21, -0.21, 0.21), (0.24, -0.17, 0.05)],
    "front.L": [(0.27, 0.08, 0.33), (0.39, 0.05, 0.19), (0.44, -0.02, 0.05)],
    "back.R": [(-0.20, -0.11, 0.30), (-0.30, -0.20, 0.19), (-0.22, -0.15, 0.05)],
    "back.L": [(-0.12, 0.10, 0.30), (-0.20, 0.15, 0.17), (-0.13, 0.06, 0.05)],
}
for nm, pts in LEGS.items():
    bone = nm if nm.startswith("front") else "body"
    loft(f"leg_{nm}", pts, [0.06, 0.047, 0.04], [0.06, 0.047, 0.04], "skin", bone, 14, 12, up=(0, 1, 0.3))
    w = Vector(pts[-1])
    # chameleon mitten feet: one bundle grips the top, the other wraps over the front edge
    ellipsoid(f"toe_top_{nm}", (0.05, 0.065, 0.032), (w.x, w.y + 0.04, 0.025), "skin", bone, 10, 6)
    ellipsoid(f"toe_front_{nm}", (0.05, 0.03, 0.07), (w.x, -0.115, -0.01), "skin", bone, 10, 6)

# tail: down off the corner, then a spiral that holds the brush
SPC = Vector((-0.66, -0.04, 0.27))
tail_pts = [(-0.30, 0.0, 0.31), (-0.42, -0.01, 0.25), (-0.52, -0.02, 0.15), (-0.60, -0.03, 0.095)]
turns, R0, R1 = 1.35, 0.185, 0.05
n = 22
for i in range(1, n + 1):
    u = i / n
    th = -math.pi / 2 - u * turns * 2 * math.pi
    r = R0 + (R1 - R0) * u ** 0.9
    tail_pts.append((SPC.x + r * math.cos(th) + 0.06 * (1 - u) ** 3, SPC.y - 0.05 * u, SPC.z + r * math.sin(th)))
loft("tail", tail_pts, [0.095, 0.075, 0.06, 0.05, 0.04, 0.03, 0.022], [0.10, 0.08, 0.065, 0.052, 0.04, 0.03, 0.022],
     "skin", "tail", 12, 64, up=(0, 1, 0), impasto=0.006)
# the paintbrush, threaded through the curl: handle low right, bristles up left
b0, b1 = SPC + Vector((0.25, -0.06, -0.24)), SPC + Vector((-0.16, -0.06, 0.31))
bd = (b1 - b0).normalized()
L_ = (b1 - b0).length
loft("handle", [b0, b0 + bd * L_ * 0.5, b0 + bd * L_ * 0.78], [0.016, 0.024, 0.02], [0.016, 0.024, 0.02], "wood", "tail", 10, 6, up=(0, 1, 0))
cylinder("ferrule", 0.022, 0.026, 0.07, b0 + bd * (L_ * 0.78 + 0.03), bd, "steel", "tail", 14)
ellipsoid("bristles", (0.032, 0.032, 0.07), b0 + bd * (L_ * 0.78 + 0.1), "bristle", "tail", 12, 8,
          rot=Vector((0, 0, 1)).rotation_difference(bd), shape=lambda c: Vector((c.x * (1 - 0.55 * max(c.z, 0)), c.y * (1 - 0.55 * max(c.z, 0)), c.z)))
ellipsoid("paint_tip", (0.022, 0.022, 0.04), b0 + bd * (L_ * 0.78 + 0.16), "paint", "tail", 10, 8,
          rot=Vector((0, 0, 1)).rotation_difference(bd), shape=lambda c: Vector((c.x * (1 - 0.6 * max(c.z, 0)), c.y * (1 - 0.6 * max(c.z, 0)), c.z)))

# lanyard and badge, hanging on the near side of the chest
BADGE = Vector((0.30, -0.185, 0.28))
loft("cord_a", [(0.22, -0.11, 0.49), (0.24, -0.165, 0.42), (BADGE.x - 0.015, -0.19, BADGE.z + 0.075)], [0.009] * 2, [0.009] * 2, "cord", "body", 6, 10, up=(0, 1, 0))
loft("cord_b", [(0.40, -0.13, 0.47), (0.36, -0.18, 0.40), (BADGE.x + 0.015, -0.19, BADGE.z + 0.075)], [0.009] * 2, [0.009] * 2, "cord", "body", 6, 10, up=(0, 1, 0))
torus("clip", 0.016, 0.006, (BADGE.x, -0.19, BADGE.z + 0.075), (0, 1, 0), "badge", "body", 12, 6)
rounded_box("badge", (0.055, 0.012, 0.066), 0.012, 2, "badge", "body", BADGE)
rounded_box("badge_card", (0.04, 0.006, 0.046), 0.006, 1, "card", "body", BADGE + Vector((0, -0.01, -0.004)))
rounded_box("badge_photo", (0.014, 0.004, 0.017), 0.004, 1, "navy", "body", BADGE + Vector((-0.017, -0.016, 0.012)))
rounded_box("badge_line", (0.012, 0.004, 0.004), 0.003, 1, "navy", "body", BADGE + Vector((0.014, -0.016, 0.018)))
rounded_box("badge_line2", (0.012, 0.004, 0.004), 0.003, 1, "navy", "body", BADGE + Vector((0.014, -0.016, 0.004)))

# ================================================================= the rig
amd = bpy.data.armatures.new("KamiRig")
arm = bpy.data.objects.new("Kami", amd)
scene.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
BONES = {
    "ground": (None, (0, 0, 0)),
    "body": ("ground", (0.0, 0, 0.32)),
    "head": ("body", (0.34, -0.02, 0.46)),
    "eye.R": ("head", tuple(EYES["eye.R"][0])),
    "eye.L": ("head", tuple(EYES["eye.L"][0])),
    "smile": ("head", tuple(MOUTH)),
    "mouth": ("head", tuple(MOUTH)),
    "beret": ("head", tuple(BERET)),
    "front.R": ("body", LEGS["front.R"][0]),
    "front.L": ("body", LEGS["front.L"][0]),
    "tail": ("body", (-0.32, 0, 0.30)),
}
for n_, (p, h) in BONES.items():
    e = amd.edit_bones.new(n_)
    h = Vector(h) + OFFSET
    e.head = h
    e.tail = h + Vector((0, 0, 0.1))
    e.roll = 0
for n_, (p, _) in BONES.items():
    if p:
        amd.edit_bones[n_].parent = amd.edit_bones[p]
        amd.edit_bones[n_].use_connect = False
bpy.ops.object.mode_set(mode="OBJECT")
arm.select_set(False)

# two meshes on the one armature: the painted skin (carries COLOR_0) and everything else (doesn't)
for ob, bone in PARTS:
    vg = ob.vertex_groups.new(name=bone)
    vg.add(list(range(len(ob.data.vertices))), 1.0, "REPLACE")
GROUPS = {"KamiSkin": [o for o, _ in PARTS if o.data.materials[0] == skin],
          "KamiProps": [o for o, _ in PARTS if o.data.materials[0] != skin]}
for label, group in GROUPS.items():
    bpy.ops.object.select_all(action="DESELECT")
    for o in group:
        o.select_set(True)
    bpy.context.view_layer.objects.active = group[0]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = ob.data.name = label
    if label == "KamiSkin":
        ca = ob.data.color_attributes
        ca.active_color = ca["Col"]
        ca.render_color_index = ca.find("Col")
    ob.parent = arm
    ob.modifiers.new("rig", "ARMATURE").object = arm


# ================================================================= the clips
def clip(name):
    arm.animation_data_create()
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    arm.animation_data.action = act
    return act


def pose(frame, **bones):
    """bones = name=dict(r=(x,y,z degrees, world), l=(x,y,z world), s=(x,y,z world))"""
    for key, spec in bones.items():
        pb = arm.pose.bones[key.replace("_L", ".L").replace("_R", ".R")]
        pb.rotation_mode = ORDER.get(pb.name, "XYZ")
        rx, ry, rz = [math.radians(v) for v in spec.get("r", (0, 0, 0))]
        lx, ly, lz = spec.get("l", (0, 0, 0))
        sx, sy, sz = spec.get("s", (1, 1, 1))
        pb.rotation_euler = (rx, rz, -ry)
        pb.location = (lx, lz, -ly)
        pb.scale = (sx, sz, sy)
        for path in ("rotation_euler", "location", "scale"):
            pb.keyframe_insert(path, frame=frame)


# the waving leg swings up sideways first (world Y), then tips toward the viewer (world X)
ORDER = {"front.R": "ZYX"}
REST = dict(body={}, head={}, eye_L={}, eye_R={}, smile={}, mouth=dict(s=(1, 1, 0.02)), beret={},
            front_L={}, front_R={}, tail={})


def k(frame, **over):
    pose(frame, **{**REST, **over})


def sway(t, length, amp, cycles=1):  # seamless sine over the clip
    return amp * math.sin(2 * math.pi * cycles * t / length)


def keyed(track, f):
    """Linear interpolation through [(frame, value-tuple)] keys."""
    for (f0, v0), (f1, v1) in zip(track, track[1:]):
        if f0 <= f <= f1:
            u = (f - f0) / (f1 - f0)
            u = u * u * (3 - 2 * u)
            return tuple(a + (b - a) * u for a, b in zip(v0, v1))
    return track[-1][1]


def blink_at(f, frames):
    for b in frames:
        d = abs(f - b)
        if d < 4:
            return 0.12 + 0.88 * (d / 4)
    return 1.0


# idle, 4s: breathe and sway; Kami's left eye stays on you while the right one checks the fake
L = 120
clip("idle")
roam = [(0, (0, 0, 0)), (14, (0, 0, 0)), (26, (14, 0, -32)), (46, (14, 0, -32)), (58, (-16, 0, -18)),
        (76, (-16, 0, -18)), (88, (8, 0, 22)), (104, (8, 0, 22)), (116, (0, 0, 0)), (120, (0, 0, 0))]
for f in range(0, L + 1, 2):
    e = blink_at(f, (38, 96))
    k(f, body=dict(l=(0, 0, 0.008 + sway(f, L, 0.008, 2)), r=(0, sway(f, L, 1.2), 0), s=(1, 1 + sway(f, L, 0.02, 2), 1 + sway(f, L, 0.015, 2))),
      head=dict(r=(sway(f + 20, L, 2), sway(f, L, 3), sway(f + 10, L, 3))),
      eye_L=dict(s=(1, 1, e)), eye_R=dict(r=keyed(roam, f), s=(1, 1, e)),
      tail=dict(r=(0, sway(f + 30, L, 4), 0)),
      front_R=dict(r=(0, sway(f, L, 1.5), 0)))

# wave, 2.4s: the near front foot lifts and waves; both eyes on the viewer
L = 72
clip("wave")
for f in range(0, L + 1, 2):
    u = f / L
    env = min(1, min(u, 1 - u) * 5)
    env = env * env * (3 - 2 * env)
    k(f, body=dict(r=(3 * env, -7 * env, 0), l=(0, 0, 0.02 * env)),
      head=dict(r=(0, 2 * env, -8 * env)),
      front_R=dict(r=(14 * env, (163 + 18 * math.sin(u * math.pi * 6)) * env, 0)),
      eye_L=dict(r=(0, 0, 4 * env)), eye_R=dict(r=(0, 0, -4 * env)),
      tail=dict(r=(0, sway(f, L, 3), 0)))

# listen, 3s: lean in toward the viewer, both eyes on you and a touch wider
L = 90
clip("listen")
for f in range(0, L + 1, 3):
    e = blink_at(f, (60,))
    k(f, body=dict(r=(5, sway(f, L, 1.2), 0), l=(0, -0.015, 0.01 + sway(f, L, 0.005))),
      head=dict(r=(6, sway(f, L, 4), 0)),
      eye_L=dict(s=(1.12, 1.12, 1.12 * e)), eye_R=dict(s=(1.12, 1.12, 1.12 * e)),
      tail=dict(r=(0, sway(f, L, 3), 0)))

# think, 3s: head tilts, the two eyes roll in opposite directions
L = 90
clip("think")
for f in range(0, L + 1, 2):
    u = f / L
    env = min(1, min(u, 1 - u) * 6)
    env = env * env * (3 - 2 * env)
    a = u * 2 * math.pi
    k(f, body=dict(r=(0, 2 * env, 0), l=(0, 0, 0.006)),
      head=dict(r=(-4 * env, 10 * env, 6 * env)),
      eye_L=dict(r=(18 * math.sin(a) * env, 0, 26 * math.cos(a) * env)),
      eye_R=dict(r=(-18 * math.sin(a) * env, 0, 26 * math.cos(a) * env)),
      front_L=dict(r=(0, 4 * env, 0)),
      tail=dict(r=(0, 5 * math.sin(a) * env, 0)))

# talk, 1.6s: an uneven mouth reads as speech; an even sine reads as chewing
L = 48
clip("talk")
open_ = [0.02, 0.8, 0.25, 1.0, 0.45, 0.9, 0.1, 0.7, 0.3, 1.0, 0.5, 0.75, 0.02]
for i, m in enumerate(open_):
    f = round(i * L / (len(open_) - 1))
    k(f, mouth=dict(s=(0.85 + 0.2 * m, 1, max(m, 0.02))),
      smile=dict(s=(0.02, 1, 0.02)),
      head=dict(r=(-3 * m, sway(f, L, 3), sway(f, L, 2)), l=(0, 0, 0.006 * m)),
      body=dict(l=(0, 0, 0.004 + 0.004 * m)),
      tail=dict(r=(0, sway(f, L, 2), 0)))

CLIP_LEN = {"idle": 120, "wave": 72, "listen": 90, "think": 90, "talk": 48}


# ================================================================= export
def rest_pose():
    arm.animation_data.action = None
    for pb in arm.pose.bones:
        pb.rotation_euler = (0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)
    arm.pose.bones["mouth"].scale = (1, 0.02, 1)  # bone Y is world Z: closed mouth in the rest pose too


rest_pose()
os.makedirs(OUT, exist_ok=True)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(
    filepath=os.path.join(OUT, "kami.v1.glb"), export_format="GLB", use_selection=True,
    export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True,
    export_frame_step=2, export_def_bones=False, export_optimize_animation_size=True,
    export_skins=True, export_morph=False, export_cameras=False, export_lights=False,
    export_tangents=False, export_apply=False, export_yup=True,
    export_vertex_color="MATERIAL", export_all_vertex_colors=False,
    export_active_vertex_color_when_no_material=False)

# ================================================================= the poster
TARGET = Vector((0.02, 0.0, 0.31)) + OFFSET
cam_d = bpy.data.cameras.new("cam")
cam_d.lens = 85
cam = bpy.data.objects.new("cam", cam_d)
scene.collection.objects.link(cam)
scene.camera = cam


def aim(azimuth_deg, elev_deg, dist, target=TARGET):
    a, e = math.radians(azimuth_deg), math.radians(elev_deg)
    cam.location = target + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()


w = bpy.data.worlds.new("w")
w.use_nodes = True
bg = w.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = srgb("#D8D2C6")
bg.inputs["Strength"].default_value = 0.55
scene.world = w
for name, loc, power, size, col in (("key", (-2.2, -3.2, 3.4), 420, 1.8, "#FFF6EA"),
                                    ("fill", (3.0, -2.6, 1.0), 110, 2.5, "#EEF2FF"),
                                    ("rim", (0.6, 3.0, 3.0), 260, 1.5, "#FFFFFF")):
    d = bpy.data.lights.new(name, "AREA")
    d.energy, d.size = power, size
    d.color = srgb(col)[:3]
    o = bpy.data.objects.new(name, d)
    o.location = loc
    scene.collection.objects.link(o)
    o.rotation_euler = (TARGET - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
scene.render.engine = "CYCLES"
scene.cycles.samples = 96
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "Khronos PBR Neutral"
scene.view_settings.exposure = 0.0
scene.render.film_transparent = True
scene.render.resolution_x = scene.render.resolution_y = 640
scene.render.image_settings.file_format = "WEBP"
scene.render.image_settings.color_mode = "RGBA"
scene.render.image_settings.quality = 90


def still(action, frame, path, az=8, el=10, dist=4.6, samples=96, res=640):
    if action:
        arm.animation_data.action = bpy.data.actions[action]
    else:
        rest_pose()
    scene.frame_set(frame)
    aim(az, el, dist)
    scene.cycles.samples = samples
    scene.render.resolution_x = scene.render.resolution_y = res
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


# poster: idle while the roaming eye is off checking the fake and the other one is on you
still("idle", 66, os.path.join(OUT, "kami-poster.webp"))

if CHECKS:
    os.makedirs(CHECKS, exist_ok=True)
    scene.render.image_settings.file_format = "PNG"
    for act, f in (("idle", 32), ("idle", 66), ("wave", 30), ("listen", 40), ("think", 22), ("think", 58), ("talk", 12)):
        still(act, f, os.path.join(CHECKS, f"{act}-{f}.png"), samples=32, res=480)
        still(act, f, os.path.join(CHECKS, f"{act}-{f}-front.png"), az=0, el=4, samples=24, res=360)
    still(None, 0, os.path.join(CHECKS, "rest-front.png"), az=0, el=4, samples=32, res=480)
print("KAMI_DONE")
