#!/usr/bin/env bash
#
# Installs the img23d FLiTo runtime: Python environment, PyTorch, compiled CUDA/Metal
# extensions, checkpoint downloads and ~/.img23d/config.json.
#
#   bash scripts/setup-runtime.sh [--flito-dir DIR] [--runtime-dir DIR] [--data-dir DIR]
#                                 [--skip-models] [--from-archive PATH_OR_URL] [--yes]
#
# Linux  : needs an NVIDIA GPU (CUDA 12.8 driver). Compiles torchsparse + pytorch3d + nvdiffrast.
# macOS  : Apple silicon (MLX). Compiles pytorch3d.
#
# --from-archive installs a prebuilt, relocatable runtime made with scripts/pack-runtime.sh
# instead of downloading and compiling everything (~minutes instead of ~half an hour).
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FLITO_DIR="$HOME/.img23d/ml-flito"
RUNTIME_DIR="$HOME/.img23d/runtime"
DATA_DIR="$HOME/.img23d/data"
DOWNLOAD_MODELS=1
ARCHIVE=""
ASSUME_YES=0
PIXI_VERSION="0.82.0"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --flito-dir) FLITO_DIR="$2"; shift 2 ;;
    --runtime-dir) RUNTIME_DIR="$2"; shift 2 ;;
    --data-dir) DATA_DIR="$2"; shift 2 ;;
    --skip-models) DOWNLOAD_MODELS=0; shift ;;
    --from-archive) ARCHIVE="$2"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

OS="$(uname -s)"
ARCH="$(uname -m)"
if [ "$OS" = "Darwin" ] && [ "$ARCH" = "arm64" ]; then
  PLATFORM="osx-arm64"
elif [ "$OS" = "Linux" ]; then
  PLATFORM="linux-64"
else
  echo "unsupported platform: $OS $ARCH (need Linux x86_64 or macOS arm64)" >&2
  exit 1
fi

echo "== img23d runtime setup =="
echo "FLiTo checkout : $FLITO_DIR"
echo "Runtime        : $RUNTIME_DIR"
echo "Data           : $DATA_DIR"
echo "Platform       : $PLATFORM"

write_config() {
  local runtime="$1" flito="$2" data="$3" python="$4"
  mkdir -p "$data" "$HOME/.img23d/logs"
  cat > "$HOME/.img23d/config.json" <<EOF
{
  "runtimeDir": "$runtime",
  "flitoDir": "$flito",
  "dataDir": "$data",
  "pixiPath": "$HOME/.pixi/bin/pixi",
  "pythonPath": "$python",
  "studioPort": 7317,
  "enginePort": 7318
}
EOF
}

# ---------------------------------------------------------------- prebuilt archive
if [ -n "$ARCHIVE" ]; then
  command -v curl >/dev/null 2>&1 || { echo "curl is required to install a runtime archive" >&2; exit 1; }
  mkdir -p "$RUNTIME_DIR"
  # Stage next to the runtime (same filesystem): /tmp may be a small tmpfs.
  work="$(mktemp -d "$RUNTIME_DIR/.install-XXXXXX")"
  trap 'rm -rf "$work"' EXIT
  archive_file="$ARCHIVE"
  case "$ARCHIVE" in
    http://*|https://*)
      archive_file="$work/runtime-archive.tar.gz"
      echo "== downloading runtime archive =="
      curl -L --fail --retry 20 --retry-delay 2 --speed-time 30 --speed-limit 10000 -C - \
        -o "$archive_file" "$ARCHIVE"
      ;;
  esac
  [ -f "$archive_file" ] || { echo "runtime archive not found: $archive_file" >&2; exit 1; }
  echo "== extracting runtime =="
  stage="$work/stage"
  mkdir -p "$stage"
  case "$archive_file" in
    *.zst) tar --zstd -xf "$archive_file" -C "$stage" ;;
    *) tar -xzf "$archive_file" -C "$stage" ;;
  esac
  env_dir="$(find "$stage" -maxdepth 3 -type d -name env -print -quit)"
  [ -n "$env_dir" ] || { echo "archive does not contain an env/ directory" >&2; exit 1; }
  root="$(dirname "$env_dir")"
  mkdir -p "$RUNTIME_DIR"
  rm -rf "$RUNTIME_DIR/env" "$RUNTIME_DIR/flito"
  mv "$env_dir" "$RUNTIME_DIR/env"
  if [ -d "$root/flito" ]; then
    mv "$root/flito" "$RUNTIME_DIR/flito"
    FLITO_DIR="$RUNTIME_DIR/flito"
  fi
  if [ -x "$RUNTIME_DIR/env/bin/conda-unpack" ]; then
    echo "== fixing runtime prefixes =="
    "$RUNTIME_DIR/env/bin/conda-unpack"
  fi
  if [ ! -f "$FLITO_DIR/demos/flito/fastapi_flito_demo.py" ]; then
    echo "runtime archive has no FLiTo checkout; cloning it" >&2
    git clone --depth 1 --recurse-submodules --shallow-submodules \
      https://github.com/apple-aiml-research/ml-flito.git "$FLITO_DIR"
  fi
  write_config "$RUNTIME_DIR" "$FLITO_DIR" "$DATA_DIR" "$RUNTIME_DIR/env/bin/python"
  echo
  echo "== done (prebuilt runtime) =="
  echo "config: $HOME/.img23d/config.json"
  exit 0
fi

# ---------------------------------------------------------------- tooling
command -v curl >/dev/null 2>&1 || { echo "curl is required" >&2; exit 1; }
command -v git >/dev/null 2>&1 || { echo "git is required" >&2; exit 1; }

# ---------------------------------------------------------------- pixi
if ! command -v pixi >/dev/null 2>&1 || [ "$(pixi --version 2>/dev/null)" != "pixi $PIXI_VERSION" ]; then
  echo "== installing pixi $PIXI_VERSION =="
  curl -fsSL https://pixi.sh/install.sh | PIXI_VERSION="v$PIXI_VERSION" bash
  export PATH="$HOME/.pixi/bin:$PATH"
fi
export PIXI_NO_TELEMETRY=1

# ---------------------------------------------------------------- FLiTo checkout
if [ ! -f "$FLITO_DIR/demos/flito/fastapi_flito_demo.py" ]; then
  echo "== cloning ml-flito =="
  mkdir -p "$(dirname "$FLITO_DIR")"
  git clone --depth 1 --recurse-submodules --shallow-submodules \
    https://github.com/apple-aiml-research/ml-flito.git "$FLITO_DIR"
fi

# Let the tokenizer's mesh decoder fall back to the pure-torch sparse head when TRELLIS's
# CUDA modules (spconv + flash-attn) are not installed. Same path upstream uses on macOS.
if ! grep -q 'sparse_impl: str = "auto"' "$FLITO_DIR/src/lito/models/point_decoder.py" 2>/dev/null; then
  echo "== applying the sparse-impl fallback patch =="
  git -C "$FLITO_DIR" apply "$SCRIPT_DIR/patches/ml-flito-sparse-impl.patch" || \
    echo "warning: could not apply the sparse-impl patch; the engine may need flash-attn + spconv" >&2
fi

# ---------------------------------------------------------------- runtime env
ENV_PREFIX="$RUNTIME_DIR/.pixi/envs/default"
mkdir -p "$RUNTIME_DIR"
if [ ! -x "$ENV_PREFIX/bin/python" ]; then
  echo "== creating the Python runtime =="
  if [ "$PLATFORM" = "linux-64" ]; then
    cat > "$RUNTIME_DIR/pixi.toml" <<'EOF'
[workspace]
name = "img23d-runtime"
channels = ["conda-forge"]
platforms = ["linux-64"]

[dependencies]
python = "3.11.*"
cuda-nvcc = "12.8.*"
cuda-cudart-dev = "12.8.*"
cuda-cccl = "12.8.*"
cxx-compiler = "*"
cmake = "*"
ninja = "*"
make = "*"
pkg-config = "*"
sparsehash = "*"
EOF
  else
    cat > "$RUNTIME_DIR/pixi.toml" <<'EOF'
[workspace]
name = "img23d-runtime"
channels = ["conda-forge"]
platforms = ["osx-arm64"]

[dependencies]
python = "3.11.*"
cmake = "*"
ninja = "*"
cxx-compiler = "*"
pkg-config = "*"
EOF
  fi
  (cd "$RUNTIME_DIR" && pixi install -p "$PLATFORM")
fi
PY="$ENV_PREFIX/bin/python"
[ -x "$PY" ] || { echo "runtime python missing at $PY" >&2; exit 1; }

# ---------------------------------------------------------------- installer
if command -v uv >/dev/null 2>&1; then
  INSTALL=(uv pip install --python "$PY" --no-cache)
else
  "$PY" -m ensurepip --upgrade >/dev/null 2>&1 || true
  INSTALL=("$PY" -m pip install --no-cache-dir)
fi

echo "== installing Python dependencies =="
OPEN3D_PIN="open3d==0.20.0"
if [ "$PLATFORM" = "osx-arm64" ]; then
  OPEN3D_PIN="open3d==0.19.0"
fi
"${INSTALL[@]}" \
  torch==2.9.1 torchvision==0.24.1 torchaudio==2.9.1 \
  fastapi uvicorn httpx python-multipart \
  "numpy>=2" scipy pillow trimesh "$OPEN3D_PIN" cython \
  huggingface_hub safetensors "transformers==5.9.0" "lightning==2.6.4" "timm==1.0.27" \
  einops omegaconf pyyaml easydict tqdm rich packaging psutil requests \
  scikit-image opencv-python-headless imageio matplotlib plyfile \
  openexr qoi xatlas pygltflib xvfbwrapper \
  "rembg==2.0.69" pymatting numba llvmlite kornia onnxruntime \
  "lpips @ git+https://github.com/richzhang/PerceptualSimilarity.git" \
  "torchdiffeq @ git+https://github.com/rtqichen/torchdiffeq" \
  setuptools wheel

echo "== installing the FLiTo packages (editable) =="
"${INSTALL[@]}" --no-deps "$FLITO_DIR" "$FLITO_DIR/libraries/plibs"

if [ "$PLATFORM" = "osx-arm64" ]; then
  "${INSTALL[@]}" "mlx==0.31.2" onnxruntime
fi

# ---------------------------------------------------------------- compiled extensions
BUILD_DIR="${TMPDIR:-/tmp}/img23d-build"
mkdir -p "$BUILD_DIR"
cd "$BUILD_DIR"

if [ "$PLATFORM" = "linux-64" ]; then
  echo "== compiling CUDA extensions (this takes a while) =="
  # shellcheck disable=SC1091
  IMG23D_RUNTIME_ENV="$ENV_PREFIX" source "$SCRIPT_DIR/ml-env.sh"
  export MAX_JOBS="${MAX_JOBS:-4}" NVCC_THREADS="${NVCC_THREADS:-1}" PIP_NO_CACHE_DIR=1

  if [ ! -d torchsparse ]; then
    git clone -q https://github.com/mit-han-lab/torchsparse.git
    (cd torchsparse && git checkout -q 385f5ce8718fcae93540511b7f5832f4e71fd835)
  fi
  if ! "$PY" -c "import torchsparse" >/dev/null 2>&1; then
    echo "-- torchsparse"
    (cd torchsparse && "${INSTALL[@]}" --no-build-isolation .)
  fi

  if ! "$PY" -c "import pytorch3d" >/dev/null 2>&1; then
    echo "-- pytorch3d"
    git clone -q https://github.com/facebookresearch/pytorch3d.git || true
    (cd pytorch3d && git checkout -q 590f1630a5c83e053d7f34af2b2c0b4cb3794282 && "${INSTALL[@]}" --no-build-isolation .)
  fi

  if ! "$PY" -c "import nvdiffrast" >/dev/null 2>&1; then
    echo "-- nvdiffrast"
    "${INSTALL[@]}" --no-build-isolation "nvdiffrast @ git+https://github.com/NVlabs/nvdiffrast.git"
  fi
else
  echo "== compiling Metal extensions (pytorch3d) =="
  if ! "$PY" -c "import pytorch3d" >/dev/null 2>&1; then
    git clone -q https://github.com/facebookresearch/pytorch3d.git || true
    (cd pytorch3d && git checkout -q 590f1630a5c83e053d7f34af2b2c0b4cb3794282 && \
      MACOSX_DEPLOYMENT_TARGET=11.0 CC=clang CXX=clang++ "${INSTALL[@]}" --no-build-isolation .)
  fi
fi

# ---------------------------------------------------------------- spz
if ! "$PY" -c "import spz" >/dev/null 2>&1; then
  echo "== building spz =="
  if [ ! -d spz ]; then
    git clone -q https://github.com/nianticlabs/spz.git
    (cd spz && git checkout -q affd0ecea7fbb4c265ee119475af7ee5b2997482)
    # zlib.net no longer serves the 1.3.2 tarball; use the GitHub release.
    sed -i 's|https://zlib.net/zlib-1.3.2.tar.gz|https://github.com/madler/zlib/releases/download/v1.3.2/zlib-1.3.2.tar.gz|g' spz/CMakeLists.txt
  fi
  (cd spz && "${INSTALL[@]}" .)
fi

# ---------------------------------------------------------------- kaolin stub
# FlexiCubes imports only kaolin.utils.testing.check_tensor (a debug helper). Upstream stubs it
# on macOS; on Linux we ship the same stub instead of compiling the full kaolin toolkit.
if ! "$PY" -c "import kaolin.utils.testing" >/dev/null 2>&1; then
  echo "== installing kaolin check_tensor stub =="
  STUB="$ENV_PREFIX/lib/python3.11/site-packages/kaolin"
  mkdir -p "$STUB/utils"
  printf '"""Minimal kaolin stand-in: FlexiCubes only imports check_tensor."""\n' > "$STUB/__init__.py"
  : > "$STUB/utils/__init__.py"
  printf 'def check_tensor(*args, **kwargs):\n    return True\n' > "$STUB/utils/testing.py"
fi

# ---------------------------------------------------------------- checkpoints
mkdir -p "$DATA_DIR/checkpoints"
if [ "$DOWNLOAD_MODELS" = "1" ] && [ ! -f "$DATA_DIR/checkpoints/flito_1step.ckpt" ]; then
  echo "== downloading checkpoints (~5.2 GB) =="
  "$PY" - "$DATA_DIR/checkpoints" <<'EOF'
import sys
from huggingface_hub import hf_hub_download
local_dir = sys.argv[1]
for name in ("lito_new_ft_voxel.ckpt", "flito_1step.ckpt"):
    path = hf_hub_download(repo_id="apple/FLiTo", filename=name, local_dir=local_dir)
    print("downloaded", path)
EOF
fi

# ---------------------------------------------------------------- config
write_config "$RUNTIME_DIR" "$FLITO_DIR" "$DATA_DIR" "$ENV_PREFIX/bin/python"

echo
echo "== done =="
echo "config: $HOME/.img23d/config.json"
echo "The app can start the engine now (no pixi needed at runtime)."
