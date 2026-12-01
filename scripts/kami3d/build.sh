#!/usr/bin/env bash
# Build Kami v2: rig + animate the generated mesh in Blender, then meshopt-compress.
#   bash scripts/kami3d/build.sh [checks-dir]
# Writes assets/kami/kami.v2.glb and assets/kami/kami-poster.webp. Needs Blender 5.1 and npx.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
"$BLENDER" -b --python "$ROOT/scripts/kami3d/rig-kami.py" -- "$ROOT" ${1:-}
# -cc: meshopt compression (model-viewer decodes it natively); -kn: keep bone names.
npx --yes gltfpack@1.3.0 -i "$ROOT/assets/kami/kami.v2.raw.glb" -o "$ROOT/assets/kami/kami.v2.glb" -cc -kn
rm "$ROOT/assets/kami/kami.v2.raw.glb"
ls -la "$ROOT/assets/kami/kami.v2.glb" "$ROOT/assets/kami/kami-poster.webp"
