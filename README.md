# img23d — FLiTo Studio

Turn a single photo into a 3D model, review it, refine the mesh, and export it — locally on your
own GPU. Built around Apple's [FLiTo](https://huggingface.co/apple/FLiTo) (fast high-fidelity
image-to-3D), with a Rust/Tauri desktop shell, a React + three.js interface, and a Python model
sidecar.

![img23d reviewing a generated model](docs/screenshot.png)

- **Drop a photo** → background removal → 3D Gaussians in seconds
- **Review** the raw Gaussians or an extracted **SDF mesh** in an interactive viewer
  (orbit, wireframe, rotate/flip, screenshots)
- **Correct** the mesh: simplify, smooth, repair, remove floating parts, recenter, colour grade —
  every edit is a version you can undo
- **Export** GLB / OBJ / STL / PLY meshes or SPZ / 3DGS PLY splats
- **Cross-platform**: Linux (NVIDIA CUDA) and macOS (Apple silicon, MLX); also runs in a browser
  via Docker with LAN access

## What's inside

| | Linux | macOS |
|---|---|---|
| GPU | NVIDIA with CUDA 12.8 driver (RTX 20/30/40/50, A100, …) | Apple silicon (M1–M5) |
| RAM | 16 GB+ recommended | 16 GB+ recommended |
| Disk | ~20 GB (runtime + weights) | ~15 GB |

FLiTo's released implementation runs on **NVIDIA CUDA** and **Apple silicon (MLX)** only. AMD and
Intel GPUs are detected and listed, but generation is disabled for them (the CUDA decoders do not
build for ROCm/XPU); the viewer, corrections and exports still work. CPU inference is not
supported on Linux.

## Architecture

```
┌──────────────────────── img23d (Rust / Tauri) ────────────────────────┐
│  window · native dialogs · config · process supervision                │
│  ┌────────────────── React + three.js + Spark.js ──────────────────┐   │
│  │  upload · generation settings · splat/mesh viewer · corrections │   │
│  │  history · exports                                               │   │
│  └──────────────────────────┬─────────────────────────────────────┘   │
│                             │ HTTP + SSE (127.0.0.1:7317)              │
│  ┌──────────────────────────▼─────────────────────────────────────┐   │
│  │  studio backend (Python/FastAPI)                                │   │
│  │  jobs · history · mesh corrections · exports · model downloads  │   │
│  └──────────────────────────┬─────────────────────────────────────┘   │
│                             │ HTTP + SSE (127.0.0.1:7318)              │
│  ┌──────────────────────────▼─────────────────────────────────────┐   │
│  │  FLiTo engine (upstream ml-flito)                               │   │
│  │  rembg · FLiTo generator · LiTo tokenizer · FlexiCubes          │   │
│  └────────────────────────────────────────────────────────────────┘   │
└────────────────────────────────────────────────────────────────────────┘
```

The Rust shell owns the app lifecycle and spawns the Python processes through the interpreter
recorded at setup (`pythonPath`); pixi is only used to build the runtime. The UI never talks to
the engine directly.

## Run

### 1. Install the app

**Linux — `.deb` / `.rpm`** (from the releases page or built locally):

```bash
sudo apt install ./img23d_0.1.0_amd64.deb      # Debian/Ubuntu
sudo dnf install ./img23d-0.1.0-1.x86_64.rpm    # Fedora/RHEL
```

Then launch **img23d** from your applications menu.

**macOS — `.dmg`**: open it and drag **img23d** into Applications (macOS 14+, Apple silicon).

The packages are small (~6 MB): they contain the app; the FLiTo engine installs on first launch.

### 2. First run — one-click engine setup

The welcome screen has a single **Install engine** button. It sets up Python, PyTorch and the
CUDA/Metal extensions (~10 GB download, 10–30 minutes) and writes `~/.img23d/config.json`. Model
weights (~5 GB) download on first use.

For a fast install, build a prebuilt runtime archive once and point the app at it:

```bash
bash scripts/pack-runtime.sh          # -> img23d-runtime-<platform>.tar.gz (~5 GB)
# host the archive or keep it local, then either:
IMG23D_RUNTIME_ARCHIVE=/path/or/URL img23d
# or:
echo /path/or/URL > ~/.img23d/runtime-archive
```

The wizard detects the archive and switches to a one-minute "Download & install" flow.

### 3. Browser + LAN (Docker)

The same app can run as a web service: the backend serves the built UI, so any browser on the
LAN can use it.

```bash
bash scripts/docker-build.sh     # lightweight image (~1 GB)
bash scripts/docker-up.sh        # start; prints http://<lan-ip>:7317
bash scripts/docker-up.sh stop   # stop
```

The lightweight image mounts the runtime the desktop app already installed
(`~/.img23d/config.json` supplies `pythonPath`, `flitoDir`, `dataDir`). Requirements: Docker with
the NVIDIA Container Toolkit (`--gpus all`). Weights, history and settings stay on the host;
torch/rembg caches are mounted when present.

For a self-contained image (runtime baked in, ~18 GB):

```bash
bash scripts/pack-runtime.sh
bash scripts/docker-build.sh --full
```

Notes: only port 7317 is published (the engine stays internal); there is no authentication, so
keep it on a trusted network; the 3D viewer needs WebGL2 in the client browser.

## Build

### 1. Runtime (Python + FLiTo)

```bash
bash scripts/setup-runtime.sh
```

Clones `ml-flito`, installs pixi + PyTorch, compiles the CUDA/Metal extensions, downloads the
first checkpoints and writes `~/.img23d/config.json`. Options:
`--flito-dir`, `--runtime-dir`, `--data-dir`, `--skip-models`, `--from-archive PATH_OR_URL`,
`--yes`.

### 2. App (development)

```bash
npm install
npm run dev          # source scripts/env.sh && npx tauri dev
```

On Linux without system WebKitGTK dev headers (and no sudo), build the Tauri shell against a
local sysroot first:

```bash
bash scripts/sysroot-linux.sh
```

### 3. Packages

```bash
npx tauri build --bundles deb,rpm     # Linux (RPM needs rpmbuild on PATH)
npx tauri build --bundles dmg         # macOS
```

CI (`.github/workflows/packages.yml`) builds `.deb` + `.rpm` on Linux and `.dmg` on macOS for
every `v*` tag.

## Using the app

1. **Drop an image** (or paste with `Ctrl+V`). The engine cuts the object out with `rembg`
   (BRIA RMBG-2.0 is available in Settings; it is non-commercial).
2. **Generate** (`G`). Pick a model from the top bar; each checkpoint ships its own sampling
   defaults.
3. **Review** the Gaussians, or toggle **Mesh** to extract the SDF mesh (the tokenizer's
   FlexiCubes decoder) with vertex colours. The viewer converts FLiTo's Z-up frame to Y-up, so
   the subject stands upright; rotate (90° left/right) and flip (horizontal/vertical) buttons let
   you inspect it from any side, and the orientation is remembered per result.
4. **Correct** the mesh. Every operation creates a version (`v0`, `v1`, …) with undo/reset:
   simplify, smooth, repair (weld, degenerate faces, holes, normals), clean floating parts,
   recenter, colour grade.
5. **Export** (`E`): GLB keeps vertex colours; OBJ/STL are geometry-only; SPZ and 3DGS PLY are
   the raw splats. Files keep FLiTo's original Z-up frame (the rotate/flip controls are a view
   transform).

Keyboard: `G` generate · `M` Gaussians/mesh · `R` reset view · `Esc` close dialogs.

### Models

| Model | Quality | Speed | Size |
|---|---|---|---|
| FLiTo 1-step | prototyping | fastest (~0.04 s sampling on an RTX 5060 Ti) | 4.06 GB |
| FLiTo 4-step · DMD | high | fast (~1.5 s) | 3.61 GB |
| FLiTo 4-step · MF | high | fast (~10 s) | 4.06 GB |
| LiTo teacher (25 steps) | highest | slow (~2 min) | 3.61 GB |

The tokenizer (`lito_new_ft_voxel.ckpt`, 1.1 GB) downloads with the first model. Switching models
restarts the engine onto the chosen checkpoint.

### Sampling settings

Steps, solver and CFG are seeded from each checkpoint's recorded recipe and are **remembered per
model** — your preferred recipe survives model switches and restarts. "Reset" returns to the
checkpoint defaults. For people, the 4-step students do better with **10 steps + Heun** than with
the 4-step default (FLiTo is trained on Objaverse, which has few humans).

## Project layout

```
src/                 React app (UI, three.js viewer, Spark splats)
src-tauri/           Rust shell (Tauri v2): config, sidecar supervision, native dialogs
backend/studio/      FastAPI studio backend: jobs, corrections, exports, engine proxy
backend/main.py      studio entrypoint (spawned by the Rust shell, or run directly for web mode)
scripts/setup-runtime.sh   installs the FLiTo runtime + weights
scripts/pack-runtime.sh    packs a relocatable runtime archive for fast installs
scripts/sysroot-linux.sh   local WebKitGTK/GTK dev sysroot for Tauri (no sudo)
scripts/ml-env.sh          build environment for CUDA extensions
scripts/docker-build.sh    web container image (default lightweight; --full self-contained)
scripts/docker-up.sh       compose service for LAN access
scripts/dev.sh             dev launcher (sources env.sh)
docker/                    Dockerfile (self-contained) + Dockerfile.mounted
```

Data lives in `~/.img23d/data` (checkpoints, jobs, settings); logs in `~/.img23d/logs`.

## Troubleshooting

- **Engine stuck on "Starting…"** — the first start compiles CUDA kernels (nvdiffrast JIT) and
  downloads DINOv2/VGG/RMBG/TRELLIS weights (~3 GB). Watch the log in Settings → Engine log, or
  `~/.img23d/logs/studio-backend.log`.
- **"Generate again to extract a mesh"** — the SDF mesh is decoded from the shape tokens kept by
  the engine that produced a result. After an engine restart (or a model switch) those tokens are
  gone; extract the mesh before switching models, or generate again.
- **Mesh colours** — the SDF mesh stores `COLOR_0` vertex colours; img23d reads them directly from
  the GLB and re-projects them through simplify/repair, so corrections stay coloured.
- **FlexiCubes out of memory** — on GPUs under 32 GB the app runs FlexiCubes on the CPU
  automatically.
- **Thin/"alien" human results** — use 10 steps + Heun (see Sampling settings).
- **Installer runs out of space** — the engine needs ~15 GB free in `~/.img23d`; the installer
  stages next to the runtime directory, so a small `/tmp` is fine.
- **`cuda_runtime_api.h` not found while compiling extensions** — use `scripts/ml-env.sh`.
- **Tauri build fails on Linux** — run `scripts/sysroot-linux.sh`, then `scripts/dev.sh`.
- **BRIA background removal** — accept BRIA's terms at
  https://huggingface.co/briaai/RMBG-2.0 and `hf auth login`; otherwise use `u2net`.

## Licenses

- FLiTo code and checkpoints: Apple Machine Learning Research Model license (see
  [ml-flito](https://github.com/apple-aiml-research/ml-flito)).
- BRIA RMBG-2.0 (optional background removal): non-commercial.
- img23d code: provided as-is for use with the FLiTo release.
