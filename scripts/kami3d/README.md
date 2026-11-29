# Kami, the 3D mascot

The paint-swirled Namaqua chameleon from `mascot-concepts/3-chameleon.png`, built by `build-kami.py` and nothing else. Never hand-edit the GLB.

    /Applications/Blender.app/Contents/MacOS/Blender -b --python scripts/kami3d/build-kami.py -- "$PWD" [checks-dir]

Output: `assets/kami/kami.v1.glb` and `assets/kami/kami-poster.webp` (640x640, transparent). With a `checks-dir` it also renders
one still per clip there, in three-quarter and front views, for eyeballing. Bump the GLB file name when the model changes,
because `/assets/*` is cached.

- **No image textures.** The oil-paint skin is a `Col` vertex-colour attribute (exported as `COLOR_0`, wired into the skin
  material through a Color Attribute node) plus a little impasto relief in the geometry. The skin and the props are two meshes
  on one armature, so only the skin carries `COLOR_0`. Colours are per vertex and continuous: each stroke blends half-way
  into its neighbour at the edge, because a hard jump inside a face reads as pixel blocks at the 140 px widget size.
- **The frame is a short corner piece** (about Kami's body width, closed at the right with an end moulding), because
  model-viewer frames the whole bounding box and a long rail makes Kami small.
- **Clips:** `idle`, `wave`, `listen`, `think`, `talk`. The widget plays them by name through `model-viewer`.
- **The signature:** `eye.L` and `eye.R` are separate bones. In `idle` one eye stays on you while the other roams (checking
  the fake); in `think` they roll in opposite directions. Blinks squash the whole turret.
- **All bones point +Z with no roll,** so `pose()` speaks in world axes. Kami faces -Y in Blender, which is toward the default
  glTF camera after the +Y-up export.
- **`mouth` and `smile` are two separate parts.** `talk` hides the smile and scales an uneven open mouth, because an even
  sine reads as chewing. The mouth is scaled closed in the rest pose.
- **Sides are Kami's own:** `.R` is Kami's right, which is the viewer's left for the eyes and the near side (-Y) for the front
  legs. `wave` uses `front.R`, rotated in ZYX order so it swings up sideways before tipping toward the viewer.
- **Poster:** Cycles, 96 samples, denoised, "Khronos PBR Neutral" so it matches model-viewer (AgX washes the yellows to cream).
