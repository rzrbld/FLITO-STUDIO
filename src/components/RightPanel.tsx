import { useState, type ReactNode } from "react";
import { Cuboid, Download, Move3d, Shapes, Wand2 } from "lucide-react";
import { useStudio } from "../store";
import { formatBytes, formatNumber, relativeTime } from "../lib/format";
import { Slider, Spinner, Switch } from "./ui";

function Card({ title, chip, children }: { title: string; chip?: string; children: ReactNode }) {
  return (
    <section className="panel p-3.5">
      <div className="mb-2.5 flex items-center justify-between">
        <span className="label">{title}</span>
        {chip && <span className="chip">{chip}</span>}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[9px] border border-white/[0.05] bg-black/20 px-2 py-1.5">
      <div className="text-[9px] tracking-wide text-white/30 uppercase">{label}</div>
      <div className="mt-0.5 truncate font-mono text-[11.5px] text-white/80 tabular-nums">{value}</div>
    </div>
  );
}

function ResultCard() {
  const job = useStudio((state) => state.activeJob);
  const health = useStudio((state) => state.health);
  if (!job) {
    return (
      <Card title="Result">
        <p className="text-[11px] leading-relaxed text-white/30">
          Generate a model to see its stats and refinement tools.
        </p>
      </Card>
    );
  }
  const version = job.mesh_versions.find((item) => item.id === job.active_version);
  const model = health?.models.find((item) => item.id === job.model_id);
  return (
    <Card title="Result" chip={model?.quality}>
      <div className="text-[14px] font-semibold tracking-tight">{job.model_name}</div>
      <div className="mt-0.5 text-[10.5px] text-white/40">
        {relativeTime(job.created_at)} · {job.device ?? "—"}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        <Stat label="Splats" value={job.spz_file ? "✓" : "—"} />
        <Stat label="Faces" value={formatNumber(version?.faces)} />
        <Stat label="Verts" value={formatNumber(version?.vertices)} />
      </div>
      <div className="mt-2 space-y-0.5 text-[10px] text-white/35">
        {job.spz_size_bytes ? <div>SPZ · {formatBytes(job.spz_size_bytes)}</div> : null}
        {job.ply_size_bytes ? <div>3DGS PLY · {formatBytes(job.ply_size_bytes)}</div> : null}
      </div>
    </Card>
  );
}

function MeshCard() {
  const job = useStudio((state) => state.activeJob);
  const health = useStudio((state) => state.health);
  const meshing = useStudio((state) => state.meshing);
  const correcting = useStudio((state) => state.correcting);
  const extractMesh = useStudio((state) => state.extractMesh);
  const applyCorrections = useStudio((state) => state.applyCorrections);
  const activateVersion = useStudio((state) => state.activateVersion);
  const [simplify, setSimplify] = useState(60);
  const [smooth, setSmooth] = useState(3);
  const [exposure, setExposure] = useState(0);
  const [saturation, setSaturation] = useState(1);
  const [colorOpen, setColorOpen] = useState(false);

  if (!job) return null;

  const stale =
    Boolean(job.session_id) &&
    Boolean(health?.engine.session_id) &&
    job.session_id !== health?.engine.session_id;

  if (!job.mesh_versions.length) {
    return (
      <Card title="Mesh">
        <p className="text-[11px] leading-relaxed text-white/35">
          Turn the Gaussians into an editable triangle mesh with vertex colours.
        </p>
        {stale && (
          <div className="mt-2 rounded-[9px] border border-warn-400/25 bg-warn-400/[0.07] px-2.5 py-2 text-[10px] leading-relaxed text-warn-400/90">
            The engine restarted since this result, so its shape tokens are gone. Generate again to extract a mesh.
          </div>
        )}
        <button
          onClick={() => void extractMesh()}
          disabled={meshing || stale}
          title={stale ? "Generate again to extract a mesh" : undefined}
          className="btn btn-primary mt-2.5 h-10 w-full gap-2 text-[12px]"
        >
          {meshing ? (
            <>
              <Spinner size={13} />
              Extracting…
            </>
          ) : (
            <>
              <Cuboid size={14} />
              Extract SDF mesh
            </>
          )}
        </button>
      </Card>
    );
  }

  const activeIndex = job.mesh_versions.findIndex((item) => item.id === job.active_version);
  const active = job.mesh_versions[Math.max(0, activeIndex)];
  const canUndo = activeIndex > 0;
  const targetFaces = Math.max(64, Math.round(active.faces * (simplify / 100)));

  return (
    <Card title="Mesh" chip={`${formatNumber(active.faces)} faces`}>
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap gap-1">
          {job.mesh_versions.map((version, index) => (
            <button
              key={version.id}
              title={version.label}
              onClick={() => {
                if (version.id !== job.active_version) void activateVersion(version.id);
              }}
              className={`rounded-full border px-2 py-0.5 font-mono text-[9.5px] transition-colors ${
                version.id === job.active_version
                  ? "border-accent-500/45 bg-accent-500/15 text-accent-300"
                  : "border-white/[0.08] text-white/40 hover:border-white/[0.18] hover:text-white/70"
              }`}
            >
              v{index}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button
            disabled={!canUndo || correcting}
            onClick={() => {
              const previous = job.mesh_versions[activeIndex - 1];
              if (previous) void activateVersion(previous.id);
            }}
            className="text-[10px] text-white/45 transition-colors hover:text-white/80 disabled:opacity-30"
          >
            Undo
          </button>
          <span className="text-white/15">·</span>
          <button
            disabled={activeIndex === 0 || correcting}
            onClick={() => void activateVersion(job.mesh_versions[0].id)}
            className="text-[10px] text-white/45 transition-colors hover:text-white/80 disabled:opacity-30"
          >
            Reset
          </button>
        </div>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <Stat label="Vertices" value={formatNumber(active.vertices)} />
        <Stat label="Label" value={active.label === "SDF mesh" ? "Original" : "Adjusted"} />
      </div>

      <div className="mt-3 space-y-3">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10.5px] text-white/45">Simplify</span>
            <span className="font-mono text-[10px] text-white/40">→ {formatNumber(targetFaces)} faces</span>
          </div>
          <div className="flex items-center gap-2">
            <Slider
              value={simplify}
              min={5}
              max={100}
              step={5}
              disabled={correcting}
              onChange={setSimplify}
              valueLabel={`${simplify}%`}
            />
            <button
              disabled={correcting}
              onClick={() => void applyCorrections([{ type: "simplify", ratio: simplify / 100 }])}
              className="btn h-7 shrink-0 px-2 text-[10.5px]"
            >
              {correcting ? <Spinner size={10} /> : "Apply"}
            </button>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10.5px] text-white/45">Smooth</span>
            <span className="font-mono text-[10px] text-white/40">×{smooth}</span>
          </div>
          <div className="flex items-center gap-2">
            <Slider
              value={smooth}
              min={1}
              max={10}
              step={1}
              disabled={correcting}
              onChange={setSmooth}
              valueLabel={`${smooth}`}
            />
            <button
              disabled={correcting}
              onClick={() => void applyCorrections([{ type: "smooth", iterations: smooth }])}
              className="btn h-7 shrink-0 px-2 text-[10.5px]"
            >
              {correcting ? <Spinner size={10} /> : "Apply"}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            disabled={correcting}
            onClick={() => void applyCorrections([{ type: "repair" }])}
            className="btn h-8 gap-1.5 px-1.5 text-[10.5px]"
            title="Weld vertices, remove degenerate faces, fill holes, fix normals"
          >
            <Wand2 size={11} />
            Repair
          </button>
          <button
            disabled={correcting}
            onClick={() => void applyCorrections([{ type: "clean", min_faces: 200 }])}
            className="btn h-8 gap-1.5 px-1.5 text-[10.5px]"
            title="Remove small floating parts"
          >
            <Shapes size={11} />
            Clean
          </button>
          <button
            disabled={correcting}
            onClick={() => void applyCorrections([{ type: "recenter" }])}
            className="btn h-8 gap-1.5 px-1.5 text-[10.5px]"
            title="Move the bounding-box centre to the origin"
          >
            <Move3d size={11} />
            Recenter
          </button>
        </div>

        <div className="rounded-[10px] border border-white/[0.05] bg-black/15 p-2">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] text-white/55">Colour grade</span>
            <Switch checked={colorOpen} onChange={setColorOpen} />
          </div>
          {colorOpen && (
            <div className="mt-2 space-y-2">
              <div>
                <div className="mb-1 flex justify-between text-[10px] text-white/40">
                  <span>Exposure</span>
                  <span className="font-mono">{exposure > 0 ? `+${exposure.toFixed(2)}` : exposure.toFixed(2)}</span>
                </div>
                <Slider
                  value={exposure}
                  min={-1}
                  max={1}
                  step={0.05}
                  disabled={correcting}
                  onChange={setExposure}
                  valueLabel={`${exposure.toFixed(2)}`}
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[10px] text-white/40">
                  <span>Saturation</span>
                  <span className="font-mono">{saturation.toFixed(2)}</span>
                </div>
                <Slider
                  value={saturation}
                  min={0}
                  max={2}
                  step={0.05}
                  disabled={correcting}
                  onChange={setSaturation}
                  valueLabel={`${saturation.toFixed(2)}`}
                />
              </div>
              <button
                disabled={correcting}
                onClick={() =>
                  void applyCorrections([
                    {
                      type: "color",
                      exposure,
                      saturation,
                      contrast: 1.0,
                      temperature: 0.0,
                    },
                  ])
                }
                className="btn h-7 w-full text-[10.5px]"
              >
                {correcting ? <Spinner size={10} /> : "Apply colour grade"}
              </button>
            </div>
          )}
        </div>
      </div>

      <p className="mt-2.5 text-[9.5px] leading-relaxed text-white/25">
        Corrections create a new mesh version. The original Gaussians stay untouched.
      </p>
    </Card>
  );
}

const FORMATS = [
  { id: "glb", label: "GLB", needs: "mesh" },
  { id: "obj", label: "OBJ", needs: "mesh" },
  { id: "stl", label: "STL", needs: "mesh" },
  { id: "ply", label: "PLY", needs: "mesh" },
  { id: "spz", label: "SPZ", needs: "splats" },
  { id: "splat_ply", label: "3DGS PLY", needs: "splats" },
] as const;

function ExportCard() {
  const job = useStudio((state) => state.activeJob);
  const exporting = useStudio((state) => state.exporting);
  const exportArtifact = useStudio((state) => state.exportArtifact);
  const [format, setFormat] = useState<string>("glb");

  if (!job) return null;
  const hasMesh = Boolean(job.mesh_versions.length);
  const hasSplats = Boolean(job.spz_file);
  const selected = FORMATS.find((item) => item.id === format) ?? FORMATS[0];
  const blocked = selected.needs === "mesh" ? !hasMesh : !hasSplats;
  const extension = selected.id === "splat_ply" ? "ply" : selected.id;
  const versionSuffix = selected.needs === "mesh" ? (job.active_version ?? "v0") : "splats";

  return (
    <Card title="Export">
      <div className="grid grid-cols-3 gap-1.5">
        {FORMATS.map((item) => {
          const disabled = item.needs === "mesh" ? !hasMesh : !hasSplats;
          const active = item.id === format;
          return (
            <button
              key={item.id}
              disabled={disabled}
              onClick={() => setFormat(item.id)}
              className={`rounded-[9px] border px-1 py-2 text-[10.5px] font-medium transition-colors ${
                active
                  ? "border-accent-500/45 bg-accent-500/15 text-accent-300"
                  : "border-white/[0.07] text-white/55 hover:border-white/[0.16] hover:text-white/80"
              } ${disabled ? "cursor-not-allowed opacity-30" : ""}`}
              title={
                item.needs === "mesh"
                  ? hasMesh
                    ? undefined
                    : "Extract a mesh first"
                  : hasSplats
                    ? undefined
                    : "No splats available"
              }
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="mt-2 truncate rounded-[8px] bg-black/25 px-2 py-1.5 font-mono text-[10px] text-white/40">
        {blocked ? (
          <span className="text-warn-400/70">
            {selected.needs === "mesh" ? "Extract a mesh first" : "No splats for this job"}
          </span>
        ) : (
          `img23d-…-${versionSuffix}.${extension}`
        )}
      </div>
      <button
        onClick={() => void exportArtifact(selected.id, job.active_version)}
        disabled={blocked || exporting}
        className="btn btn-primary mt-2.5 h-10 w-full gap-2 text-[12px]"
      >
        {exporting ? (
          <>
            <Spinner size={13} />
            Exporting…
          </>
        ) : (
          <>
            <Download size={14} />
            Export {selected.label}
          </>
        )}
      </button>
    </Card>
  );
}

export function RightPanel() {
  return (
    <aside className="h-full min-h-0 overflow-y-auto border-l border-white/[0.06] bg-ink-950/30 p-3">
      <div className="space-y-3">
        <ResultCard />
        <MeshCard />
        <ExportCard />
      </div>
    </aside>
  );
}
