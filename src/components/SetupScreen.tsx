import { useEffect, useRef, useState } from "react";
import {
  Boxes,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  FolderOpen,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import {
  envFlag,
  installEngine,
  installSource,
  isTauri,
  onInstallEvent,
  openExternal,
  pickDirectory,
  restartBackend,
  saveAppConfig,
} from "../lib/platform";
import { formatSeconds } from "../lib/format";
import { useStudio } from "../store";
import { Spinner, useNow } from "./ui";

export function SetupScreen() {
  const init = useStudio((state) => state.init);
  const addToast = useStudio((state) => state.addToast);
  const [mode, setMode] = useState<"install" | "advanced">("install");
  const [installing, setInstalling] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [flitoDir, setFlitoDir] = useState("~/.img23d/ml-flito");
  const [runtimeDir, setRuntimeDir] = useState("~/.img23d/runtime");
  const [pythonPath, setPythonPath] = useState("");
  const [saving, setSaving] = useState(false);
  const [source, setSource] = useState<"archive" | "build">("build");
  const startRef = useRef<number | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const now = useNow(500);
  const elapsed = startRef.current ? (now - startRef.current) / 1000 : 0;

  useEffect(() => {
    if (!isTauri) return;
    const unlisteners: Array<() => void> = [];
    void (async () => {
      const log = await onInstallEvent("install-log", (line) => {
        setLogs((previous) => [...previous.slice(-300), line]);
        setInstalling(true);
        setError(null);
        if (startRef.current === null) startRef.current = Date.now();
      });
      const finished = await onInstallEvent("install-done", () => {
        setInstalling(false);
        setDone(true);
        addToast({ kind: "success", text: "FLiTo engine installed" });
        window.setTimeout(async () => {
          try {
            await restartBackend();
          } finally {
            await init();
            window.setTimeout(() => void useStudio.getState().refreshHealth(), 1500);
          }
        }, 800);
      });
      const failed = await onInstallEvent("install-error", (message) => {
        setInstalling(false);
        setError(message || "The installer failed. Review the log below.");
      });
      for (const unlisten of [log, finished, failed]) {
        if (unlisten) unlisteners.push(unlisten);
      }
    })();
    return () => unlisteners.forEach((unlisten) => unlisten());
  }, [addToast, init]);

  useEffect(() => {
    if (!isTauri) return;
    void installSource().then(setSource);
    void envFlag("IMG23D_AUTO_INSTALL").then((auto) => {
      if (auto) void installEngine(null);
    });
  }, []);

  useEffect(() => {
    const node = logRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [logs]);

  async function browse(setter: (value: string) => void, title: string) {
    const path = await pickDirectory(title);
    if (path) setter(path);
  }

  async function save() {
    setSaving(true);
    try {
      await saveAppConfig({
        runtimeDir,
        flitoDir,
        dataDir: "~/.img23d/data",
        pixiPath: "~/.pixi/bin/pixi",
        pythonPath,
        studioPort: 7317,
        enginePort: 7318,
      });
      await restartBackend();
      addToast({ kind: "success", text: "Configuration saved — starting the studio…" });
      await init();
      window.setTimeout(() => void useStudio.getState().refreshHealth(), 1500);
    } catch (error_) {
      addToast({ kind: "error", text: `Setup failed: ${error_}` });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-app noise flex h-full w-full items-start justify-center overflow-y-auto p-8">
      <div className="w-full max-w-[760px]">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-[18px] bg-gradient-to-br from-accent-500 via-accent-600 to-cyan-400 shadow-[0_10px_40px_-10px_rgba(139,92,246,0.8)]">
            <Boxes size={24} className="text-white" />
          </div>
          <h1 className="mt-4 text-[22px] font-semibold tracking-tight text-white">Welcome to img23d</h1>
          <p className="mt-1 max-w-[520px] text-[12px] leading-relaxed text-white/40">
            Turn a photo into a 3D model, review it, refine the mesh and export it. The FLiTo engine
            runs locally on your NVIDIA or Apple GPU.
          </p>
        </div>

        {mode === "install" ? (
          <div className="panel mt-7 p-6">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-accent-500/15 ring-1 ring-accent-500/25">
                <Download size={18} className="text-accent-300" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold tracking-tight text-white">Install the FLiTo engine</h2>
                <p className="mt-1 text-[11.5px] leading-relaxed text-white/40">
                  {source === "archive"
                    ? "Downloads a prebuilt runtime and installs it in about a minute. Model weights (~5 GB) download on first use."
                    : "One click sets up Python, PyTorch and the CUDA/Metal extensions. Model weights (~5 GB) download on first use."}
                </p>
              </div>
            </div>

            {installing && (
              <div className="mt-5">
                <div className="flex items-center gap-2.5">
                  <Spinner size={14} />
                  <span className="text-[12px] font-medium text-white/85">Setting up the engine…</span>
                  <span className="ml-auto font-mono text-[10.5px] text-white/40 tabular-nums">
                    {formatSeconds(elapsed)}
                  </span>
                </div>
              </div>
            )}

            {done && !installing && (
              <div className="mt-5 flex items-center gap-2.5 rounded-[10px] border border-ok-400/25 bg-ok-400/[0.08] px-3 py-2.5 text-[11.5px] text-ok-400">
                <Check size={14} />
                Engine installed — starting the studio…
              </div>
            )}

            {error && !installing && (
              <div className="mt-5 flex items-start gap-2.5 rounded-[10px] border border-err-400/30 bg-err-400/[0.08] px-3 py-2.5 text-[11.5px] leading-relaxed text-err-400">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {logs.length > 0 && (
              <div
                ref={logRef}
                className="mt-3 max-h-52 overflow-auto rounded-[10px] border border-white/[0.06] bg-black/35 p-3 font-mono text-[9.5px] leading-relaxed text-white/45"
              >
                {logs.join("\n")}
              </div>
            )}

            {!installing && !done && (
              <>
                <ul className="mt-4 space-y-1.5 text-[11px] text-white/45">
                  <li className="flex items-center gap-2">
                    <Check size={11} className="text-accent-400" />
                    Python 3.11 + PyTorch 2.9 (CUDA 12.8 on Linux, Metal on macOS)
                  </li>
                  <li className="flex items-center gap-2">
                    <Check size={11} className="text-accent-400" />
                    torchsparse, pytorch3d and nvdiffrast built for your GPU
                  </li>
                  <li className="flex items-center gap-2">
                    <Check size={11} className="text-accent-400" />
                    FLiTo code and tokenizer, ready for the app
                  </li>
                </ul>
                <button
                  onClick={() => void installEngine(null)}
                  className="btn btn-primary mt-5 h-11 w-full gap-2 text-[13px]"
                >
                  <Download size={15} />
                  {error ? "Retry installation" : source === "archive" ? "Download & install engine" : "Install engine"}
                </button>
                <p className="mt-2 text-center text-[10px] text-white/30">
                  {source === "archive"
                    ? "About a minute on a fast connection."
                    : "The first install takes 10–30 minutes depending on your connection and GPU."}
                </p>
              </>
            )}

            <div className="mt-5 flex items-center justify-between border-t border-white/[0.06] pt-3">
              <button
                onClick={() => setMode("advanced")}
                className="text-[10.5px] text-white/40 transition-colors hover:text-white/75"
              >
                Advanced: use an existing runtime
              </button>
              <button
                onClick={() => void openExternal("https://github.com/apple-aiml-research/ml-flito")}
                className="flex items-center gap-1 text-[10.5px] text-accent-300 hover:text-accent-300/75"
              >
                FLiTo docs
                <ExternalLink size={9} />
              </button>
            </div>
          </div>
        ) : (
          <div className="panel mt-7 p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-white/[0.05] ring-1 ring-white/[0.08]">
                <Terminal size={16} className="text-white/60" />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-white">Use an existing runtime</h2>
                <p className="text-[11px] text-white/40">Point the app at an installed runtime.</p>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              <div>
                <div className="mb-1 text-[10.5px] text-white/45">FLiTo checkout</div>
                <div className="flex gap-1.5">
                  <input
                    className="field flex-1 font-mono text-[11px]"
                    value={flitoDir}
                    onChange={(event) => setFlitoDir(event.target.value)}
                    placeholder="~/.img23d/ml-flito"
                  />
                  <button onClick={() => void browse(setFlitoDir, "Select the ml-flito checkout")} className="btn px-2.5">
                    <FolderOpen size={13} />
                  </button>
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10.5px] text-white/45">Runtime directory</div>
                <div className="flex gap-1.5">
                  <input
                    className="field flex-1 font-mono text-[11px]"
                    value={runtimeDir}
                    onChange={(event) => setRuntimeDir(event.target.value)}
                    placeholder="~/.img23d/runtime"
                  />
                  <button onClick={() => void browse(setRuntimeDir, "Select the img23d runtime")} className="btn px-2.5">
                    <FolderOpen size={13} />
                  </button>
                </div>
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[10.5px] text-white/45">Python interpreter (optional)</span>
                  <span className="text-[9.5px] text-white/25">empty = runtime_dir/.pixi/envs/default/bin/python</span>
                </div>
                <input
                  className="field font-mono text-[11px]"
                  value={pythonPath}
                  onChange={(event) => setPythonPath(event.target.value)}
                  placeholder="/path/to/bin/python"
                />
              </div>
              <div className="rounded-[10px] bg-black/25 px-3 py-2 text-[10px] leading-relaxed text-white/30">
                Data, jobs and checkpoints live in <code className="text-white/50">~/.img23d/data</code>.
              </div>
              <button onClick={() => void save()} disabled={saving} className="btn btn-primary h-10 w-full gap-2 text-[12.5px]">
                {saving ? <Spinner size={13} /> : <Check size={14} />}
                Save & launch
              </button>
            </div>

            <button
              onClick={() => setMode("install")}
              className="mt-4 flex items-center gap-1 text-[10.5px] text-white/40 transition-colors hover:text-white/75"
            >
              <ChevronDown size={11} className="rotate-90" />
              Back to installation
            </button>
          </div>
        )}

        <p className="mt-6 text-center text-[10px] leading-relaxed text-white/25">
          Model weights are released under the Apple Machine Learning Research Model license. BRIA
          background removal is optional and non-commercial.
        </p>
      </div>
    </div>
  );
}
