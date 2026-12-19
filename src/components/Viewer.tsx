import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  Box,
  Camera,
  Cuboid,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  RotateCcw,
  RotateCw,
  Scan,
  Undo2,
} from "lucide-react";
import { createViewer, type ViewerHandle } from "../lib/three";
import { useStudio } from "../store";
import { fileUrl } from "../lib/api";
import { isTauri, pickSavePath, writeDataUrl } from "../lib/platform";
import { formatSeconds, totalTime } from "../lib/format";
import { IconButton, Segmented, Spinner, useNow } from "./ui";

type Orientation = { quat: number[]; scale: number[] };
const IDENTITY_ORIENTATION: Orientation = { quat: [0, 0, 0, 1], scale: [1, 1, 1] };

const STAGE_LABELS: Record<string, string> = {
  prepare: "Preparing",
  preprocess: "Preprocessing image",
  sampling: "Sampling shape tokens",
  decoding: "Decoding 3D Gaussians",
  saving: "Saving result",
  compressing: "Writing splat PLY",
  mesh: "Extracting SDF mesh",
};

export function Viewer() {
  const activeJob = useStudio((state) => state.activeJob);
  const viewerMode = useStudio((state) => state.viewerMode);
  const setViewerMode = useStudio((state) => state.setViewerMode);
  const generating = useStudio((state) => state.generating);
  const meshing = useStudio((state) => state.meshing);
  const progress = useStudio((state) => state.progress);
  const addToast = useStudio((state) => state.addToast);

  const containerRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<ViewerHandle | null>(null);
  const startRef = useRef<number | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [grid, setGrid] = useState(true);
  const [autoSpin, setAutoSpin] = useState(false);
  const [orient, setOrient] = useState<Orientation>(IDENTITY_ORIENTATION);
  const orientationsRef = useRef<Map<string, Orientation>>(new Map());
  const jobId = activeJob?.id ?? null;

  const busy = generating || meshing;
  const now = useNow(500);
  const elapsed = startRef.current ? (now - startRef.current) / 1000 : 0;
  const hasMesh = Boolean(activeJob?.mesh_versions.length);

  useEffect(() => {
    if (!containerRef.current) return;
    const handle = createViewer(containerRef.current);
    handleRef.current = handle;
    return () => {
      handle.dispose();
      handleRef.current = null;
    };
  }, []);

  useEffect(() => {
    handleRef.current?.setOptions({ wireframe, grid, autoSpin });
  }, [wireframe, grid, autoSpin]);

  useEffect(() => {
    if (!jobId) return;
    setOrient(orientationsRef.current.get(jobId) ?? IDENTITY_ORIENTATION);
  }, [jobId]);

  useEffect(() => {
    handleRef.current?.setOrientation(orient.quat, orient.scale);
    if (jobId) orientationsRef.current.set(jobId, orient);
  }, [orient, jobId]);

  const isIdentity =
    orient.quat.every((value, index) => Math.abs(value - IDENTITY_ORIENTATION.quat[index]) < 1e-6) &&
    orient.scale.every((value, index) => Math.abs(value - IDENTITY_ORIENTATION.scale[index]) < 1e-6);

  function rotateObject(axis: "x" | "y", direction: 1 | -1) {
    const spin = new THREE.Quaternion().setFromAxisAngle(
      axis === "x" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0),
      direction * (Math.PI / 2),
    );
    const current = new THREE.Quaternion(orient.quat[0], orient.quat[1], orient.quat[2], orient.quat[3]);
    const next = current.premultiply(spin);
    setOrient({ ...orient, quat: [next.x, next.y, next.z, next.w] });
  }

  function flipObject(axis: "x" | "y") {
    const scale = [...orient.scale];
    scale[axis === "x" ? 0 : 1] *= -1;
    setOrient({ ...orient, scale });
  }

  useEffect(() => {
    function reset() {
      handleRef.current?.resetView();
    }
    window.addEventListener("img23d:reset-view", reset);
    return () => window.removeEventListener("img23d:reset-view", reset);
  }, []);

  useEffect(() => {
    if (busy && startRef.current === null) startRef.current = Date.now();
    if (!busy) startRef.current = null;
  }, [busy]);

  const versionId = activeJob?.active_version ?? null;
  useEffect(() => {
    const job = activeJob;
    if (!job) {
      handleRef.current?.clear();
      return;
    }
    if (viewerMode === "splats" && job.spz_file) {
      const url = fileUrl(job.id, job.spz_file);
      if (url) handleRef.current?.loadSplats(url);
      return;
    }
    if (viewerMode === "mesh") {
      const version = job.mesh_versions.find((item) => item.id === job.active_version) ?? job.mesh_versions[0];
      if (version) {
        const url = fileUrl(job.id, version.file);
        if (url) handleRef.current?.loadMesh(url);
      } else {
        handleRef.current?.clear();
      }
      return;
    }
    handleRef.current?.clear();
  }, [activeJob, viewerMode, versionId]);

  async function screenshot() {
    const dataUrl = handleRef.current?.screenshot();
    if (!dataUrl) return;
    const name = `img23d-view-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
    if (isTauri) {
      const path = await pickSavePath(name);
      if (!path) return;
      await writeDataUrl(path, dataUrl);
      addToast({ kind: "success", text: "Screenshot saved" });
    } else {
      const anchor = document.createElement("a");
      anchor.href = dataUrl;
      anchor.download = name;
      anchor.click();
    }
  }

  const stageLabel = progress ? (STAGE_LABELS[progress.stage] ?? progress.stage) : "Working";
  const seconds = activeJob ? totalTime(activeJob.timings) : null;

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden">
      <div ref={containerRef} className="viewer-vignette absolute inset-0" />

      {!activeJob && !busy && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
          <div className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-gradient-to-br from-accent-500/25 to-cyan-400/15 ring-1 ring-white/10">
            <Cuboid size={26} className="text-accent-300" />
          </div>
          <div className="text-[14px] font-medium text-white/70">Drop an image to sculpt a 3D model</div>
          <div className="max-w-[300px] text-center text-[11px] leading-relaxed text-white/35">
            FLiTo turns a single photo into 3D Gaussians in seconds, then extracts an editable mesh you can refine and
            export.
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-[12px] border border-white/[0.08] bg-ink-900/85 p-1 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.85)] backdrop-blur">
          <Segmented
            value={viewerMode}
            onChange={setViewerMode}
            options={[
              { value: "splats", label: "Gaussians" },
              { value: "mesh", label: "Mesh", disabled: !hasMesh },
            ]}
          />
          <div className="mx-1 h-4 w-px bg-white/[0.08]" />
          <IconButton title="Reset view" onClick={() => handleRef.current?.resetView()}>
            <Scan size={13} />
          </IconButton>
          <IconButton
            title="Wireframe"
            active={wireframe}
            disabled={viewerMode !== "mesh"}
            onClick={() => setWireframe((value) => !value)}
          >
            <Box size={13} />
          </IconButton>
          <IconButton title="Grid" active={grid} onClick={() => setGrid((value) => !value)}>
            <Grid3x3 size={13} />
          </IconButton>
          <IconButton title="Auto-rotate" active={autoSpin} onClick={() => setAutoSpin((value) => !value)}>
            <RotateCw size={13} />
          </IconButton>
          <IconButton title="Screenshot" onClick={() => void screenshot()}>
            <Camera size={13} />
          </IconButton>
          <div className="mx-1 h-4 w-px bg-white/[0.08]" />
          <IconButton title="Rotate 90° left" onClick={() => rotateObject("y", 1)}>
            <RotateCcw size={13} />
          </IconButton>
          <IconButton title="Rotate 90° right" onClick={() => rotateObject("y", -1)}>
            <RotateCw size={13} />
          </IconButton>
          <IconButton title="Flip horizontal" onClick={() => flipObject("x")}>
            <FlipHorizontal2 size={13} />
          </IconButton>
          <IconButton title="Flip vertical" onClick={() => flipObject("y")}>
            <FlipVertical2 size={13} />
          </IconButton>
          <IconButton title="Reset orientation" onClick={() => setOrient(IDENTITY_ORIENTATION)} disabled={isIdentity}>
            <Undo2 size={13} />
          </IconButton>
        </div>
      </div>

      {activeJob && (
        <div className="pointer-events-none absolute right-3 bottom-3 z-10 flex gap-1.5">
          <span className="chip bg-black/40 text-white/60 backdrop-blur">{activeJob.model_name}</span>
          {seconds !== null && (
            <span className="chip bg-black/40 font-mono text-white/60 backdrop-blur">{formatSeconds(seconds)}</span>
          )}
        </div>
      )}

      <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden text-[10px] text-white/25 lg:block">
        Drag to orbit · Scroll to zoom · Right-drag to pan
      </div>

      {busy && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center">
          <div className="pointer-events-auto w-[360px] rounded-[14px] border border-white/[0.08] bg-ink-900/90 p-3 shadow-2xl backdrop-blur">
            <div className="flex items-center gap-2.5">
              <Spinner size={14} />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-white/85">{stageLabel}</div>
                {progress?.message && (
                  <div className="mt-0.5 truncate text-[10px] text-white/40">{progress.message}</div>
                )}
              </div>
              <span className="font-mono text-[10.5px] text-white/40 tabular-nums">{formatSeconds(elapsed)}</span>
            </div>
            <div className="mt-2.5 h-[3px] overflow-hidden rounded-full bg-white/10">
              <div
                className="progress-shimmer h-full rounded-full transition-[width] duration-300"
                style={{ width: `${Math.max(6, progress?.pct ?? 0)}%` }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
