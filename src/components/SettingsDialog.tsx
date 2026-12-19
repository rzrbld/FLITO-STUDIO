import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw, X } from "lucide-react";
import { api } from "../lib/api";
import { openExternal } from "../lib/platform";
import { useStudio } from "../store";
import { IconButton, Select, Spinner } from "./ui";

const REMBG_OPTIONS = [
  { value: "u2net", label: "u2net · permissive (default)" },
  { value: "bria-rmbg", label: "BRIA RMBG-2.0 · best quality (non-commercial)" },
  { value: "isnet-general-use", label: "isnet-general-use" },
];

function copyText(text: string) {
  void navigator.clipboard?.writeText(text);
}

export function SettingsDialog() {
  const open = useStudio((state) => state.settingsOpen);
  const setOpen = useStudio((state) => state.setSettingsOpen);
  const health = useStudio((state) => state.health);
  const switchModel = useStudio((state) => state.switchModel);
  const addToast = useStudio((state) => state.addToast);
  const [device, setDevice] = useState("");
  const [rembg, setRembg] = useState("u2net");
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const engineDevice = health?.engine.device;
  const models = health?.models ?? [];
  const activeModel =
    models.find((model) => model.id === health?.engine.model_id) ??
    models.find((model) => model.id === health?.active_model);
  const devices = health?.devices?.devices ?? [];
  const unsupported = devices.filter((item) => !item.supported);

  useEffect(() => {
    if (!open) return;
    setDevice(engineDevice ?? health?.devices?.default_device ?? "cpu");
    api
      .engineLogs()
      .then((result) => setLogs(result.lines))
      .catch(() => undefined);
    const timer = window.setInterval(() => {
      api
        .engineLogs()
        .then((result) => setLogs(result.lines))
        .catch(() => undefined);
    }, 2500);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, engineDevice, health?.devices?.default_device, setOpen]);

  if (!open) return null;

  async function apply() {
    if (!activeModel) return;
    setBusy(true);
    await switchModel(activeModel.id, device, rembg);
    setBusy(false);
    setOpen(false);
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onMouseDown={() => setOpen(false)}>
      <div
        className="animate-float-in panel-strong flex max-h-[82vh] w-full max-w-[720px] flex-col overflow-hidden shadow-[0_40px_120px_-30px_rgba(0,0,0,0.95)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
          <div>
            <div className="text-[14px] font-semibold tracking-tight">Settings</div>
            <div className="text-[10.5px] text-white/35">Engine, hardware and diagnostics</div>
          </div>
          <IconButton title="Close" onClick={() => setOpen(false)}>
            <X size={14} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
          <section>
            <div className="label mb-2">Engine</div>
            <div className="space-y-2.5">
              <div>
                <div className="mb-1 text-[10.5px] text-white/45">Device</div>
                <Select
                  value={device}
                  onChange={setDevice}
                  options={devices.map((item) => ({
                    value: item.id,
                    label: `${item.name}${item.vram_gb ? ` · ${item.vram_gb} GB` : ""}${
                      item.supported ? "" : " · unsupported"
                    }`,
                  }))}
                />
              </div>
              {unsupported.length > 0 && (
                <div className="rounded-[10px] border border-warn-400/25 bg-warn-400/[0.07] px-3 py-2 text-[10px] leading-relaxed text-warn-400/90">
                  {unsupported.map((item) => item.reason).filter(Boolean).join(" ")} The viewer, corrections and exports
                  still work — generation needs NVIDIA CUDA or Apple silicon.
                </div>
              )}
              <div>
                <div className="mb-1 text-[10.5px] text-white/45">Background removal</div>
                <Select value={rembg} onChange={setRembg} options={REMBG_OPTIONS} />
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button onClick={() => void apply()} disabled={busy || !activeModel} className="btn btn-primary h-9 px-4 text-[12px]">
                  {busy ? <Spinner size={12} /> : <Check size={13} />}
                  Apply & restart engine
                </button>
                <span className="text-[10px] text-white/30">Restarts the FLiTo engine on the selected device.</span>
              </div>
            </div>
          </section>

          <section>
            <div className="label mb-2">Runtime</div>
            <div className="space-y-1.5">
              {[
                { label: "FLiTo checkout", value: health?.runtime.flito_dir },
                { label: "Python", value: health?.runtime.python },
                { label: "PyTorch", value: health?.runtime.torch ?? "probing…" },
              ].map((row) => (
                <div key={row.label} className="flex items-center gap-2">
                  <span className="w-[92px] shrink-0 text-[10px] text-white/35">{row.label}</span>
                  <code className="min-w-0 flex-1 truncate rounded-md bg-black/30 px-2 py-1 font-mono text-[9.5px] text-white/50">
                    {row.value ?? "—"}
                  </code>
                  {row.value && (
                    <button onClick={() => copyText(row.value!)} className="text-white/30 hover:text-white/70">
                      <Copy size={11} />
                    </button>
                  )}
                </div>
              ))}
              <button
                onClick={() => {
                  api
                    .refreshDevices()
                    .then(() => addToast({ kind: "info", text: "Refreshing hardware info…" }))
                    .catch(() => undefined);
                }}
                className="mt-1 flex items-center gap-1.5 text-[10.5px] text-white/40 transition-colors hover:text-white/75"
              >
                <RefreshCw size={10} />
                Refresh hardware
              </button>
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <span className="label">Engine log</span>
              <button
                onClick={() => copyText(logs.join("\n"))}
                className="flex items-center gap-1 text-[10px] text-white/35 hover:text-white/70"
              >
                <Copy size={10} />
                Copy
              </button>
            </div>
            <pre className="max-h-40 overflow-auto rounded-[10px] border border-white/[0.05] bg-black/35 p-2.5 font-mono text-[9px] leading-relaxed text-white/45">
              {logs.length ? logs.join("\n") : "No engine output yet."}
            </pre>
          </section>

          <section>
            <div className="label mb-2">About</div>
            <div className="text-[10.5px] leading-relaxed text-white/35">
              img23d wraps Apple's FLiTo (fast high-fidelity image-to-3D) with a review, correction and export studio.
              Model weights are released under the Apple Machine Learning Research Model license. BRIA RMBG-2.0 is
              non-commercial.
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
              {[
                { label: "FLiTo code", url: "https://github.com/apple-aiml-research/ml-flito" },
                { label: "Model weights", url: "https://huggingface.co/apple/FLiTo" },
                { label: "Spark.js", url: "https://sparkjs.dev" },
              ].map((link) => (
                <button
                  key={link.url}
                  onClick={() => void openExternal(link.url)}
                  className="flex items-center gap-1 text-[10.5px] text-accent-300 hover:text-accent-300/75"
                >
                  {link.label}
                  <ExternalLink size={9} />
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
