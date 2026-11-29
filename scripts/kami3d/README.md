# Kami in 3D (v2)

```bash
bash scripts/kami3d/build.sh [checks-dir]
```

This writes `assets/kami/kami.v2.glb` (about 500 KB, meshopt-compressed) and `assets/kami/kami-poster.webp`. A checks dir also gets a render of each clip.

## How it is made
1. **Mesh and paint come from generation, not hand modelling.**
   - Source: `source/kami-meshy.glb`, made by Meshy 7 image-to-3D on Higgsfield. It is textured, about 30k triangles, and was never edited by hand.
   - Input: the three-quarter view cropped from the kami-films character turnaround (`~/Projects/atteste/kami-films/kit/turnaround.png`), so the site and the films share one look.
   - Job `5bb0c245-2c6e-4fcc-88aa-ad763ba907b8`.
   - Why: v1 modelled Kami from primitives with vertex colours, and it read as a clay blob. Charl ruled it needed to be far better (2026-11-29).
2. **`rig-kami.py` (Blender, script only) adds what generation can't.**
   - **Eyes:** each eye turret is found from the texture itself (white eyeball plus dark pupil) and gets its own bone. Kami's eyes swivel independently: one eye on you, one eye on the fake.
   - **Other bones:** head, jaw, tail (which carries the brush) and body.
   - **Weights** are smooth distance blends computed in the script. Blender's heat weighting fails on non-manifold generated meshes.
   - **No leg bones:** a generated leg is not separate geometry, and rotating it tears the skin. Kami waves with the brush in its tail instead.
3. **`gltfpack -cc`** applies meshopt compression, which model-viewer decodes natively. The texture is a 1024 px WebP.

## Clips
The site plays these by name (`assets/kami/kami.js`):

| Clip | Length | What happens |
|---|---|---|
| `idle` | 4 s | Breathing. The near eye stays on you while the far eye roams; blinks on each eye at different times. |
| `wave` | 2.4 s | Brush flourish from the tail, a little hop, head tilt, both eyes on you. |
| `listen` | 3 s | Leans in, both eyes on you, slow blink. |
| `think` | 3 s | Eyes roll in opposite directions. |
| `talk` | 1.6 s | Uneven jaw rhythm and a head bob. |

## Browser needs
The texture is embedded in the GLB, so three.js decodes it from `blob:` URLs. That is why `_headers` allows `blob:` in `img-src` and `connect-src`, and `'wasm-unsafe-eval'` for the meshopt decoder.
