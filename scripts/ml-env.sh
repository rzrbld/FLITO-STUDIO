#!/usr/bin/env bash
# Build environment for the FLiTo ML runtime on Linux (NVIDIA).
# Source this before compiling torchsparse / pytorch3d or running the engine manually.
ENV_PREFIX="${IMG23D_RUNTIME_ENV:-$HOME/.img23d/runtime/.pixi/envs/default}"

export CUDA_HOME="$ENV_PREFIX"
export CUDA_PATH="$ENV_PREFIX"
export PATH="$ENV_PREFIX/bin:$PATH"

NVINC="$(find "$ENV_PREFIX/lib/python3.11/site-packages/nvidia" -maxdepth 3 -type d -name include 2>/dev/null | paste -sd:)"
export CPATH="$ENV_PREFIX/targets/x86_64-linux/include:$ENV_PREFIX/include${NVINC:+:$NVINC}"
export CPLUS_INCLUDE_PATH="$CPATH"
export LD_LIBRARY_PATH="$ENV_PREFIX/lib:$ENV_PREFIX/lib64${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# RTX 50 series (Blackwell) is sm_120; earlier archs stay for portability.
export TORCH_CUDA_ARCH_LIST="${TORCH_CUDA_ARCH_LIST:-8.0;9.0;10.0;12.0}"
export MAX_JOBS="${MAX_JOBS:-4}"
export NVCC_THREADS="${NVCC_THREADS:-1}"
export PIP_NO_CACHE_DIR=1
export PIXI_NO_TELEMETRY=1
