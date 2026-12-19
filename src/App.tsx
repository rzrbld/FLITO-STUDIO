import { useEffect } from "react";
import { Boxes, ImagePlus } from "lucide-react";
import { api } from "./lib/api";
import { useStudio } from "./store";
import { TopBar } from "./components/TopBar";
import { LeftPanel } from "./components/LeftPanel";
import { Viewer } from "./components/Viewer";
import { RightPanel } from "./components/RightPanel";
import { StatusBar } from "./components/StatusBar";
import { Toasts } from "./components/Toasts";
import { SettingsDialog } from "./components/SettingsDialog";
import { SetupScreen } from "./components/SetupScreen";

function Splash() {
  return (
    <div className="bg-app noise flex h-full w-full flex-col items-center justify-center gap-4">
      <div className="flex h-14 w-14 animate-pulse items-center justify-center rounded-[18px] bg-gradient-to-br from-accent-500 via-accent-600 to-cyan-400 shadow-[0_10px_40px_-10px_rgba(139,92,246,0.8)]">
        <Boxes size={24} className="text-white" />
      </div>
      <div className="text-[11px] tracking-[0.2em] text-white/30 uppercase">img23d</div>
    </div>
  );
}

export default function App() {
  const init = useStudio((state) => state.init);
  const configChecked = useStudio((state) => state.configChecked);
  const configMissing = useStudio((state) => state.configMissing);
  const setUpload = useStudio((state) => state.setUpload);
  const setDropDepth = useStudio((state) => state.setDropDepth);
  const dropDepth = useStudio((state) => state.dropDepth);
  const dropActive = dropDepth > 0;

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const jobId = params.get("job");
    if (!jobId) return;
    const mode = params.get("mode");
    void api
      .jobs()
      .then((result) => {
        const job = result.jobs.find((item) => item.id === jobId);
        if (!job) return;
        useStudio.getState().loadJob(job);
        if (mode === "mesh" && job.mesh_versions.length) {
          useStudio.getState().setViewerMode("mesh");
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => void useStudio.getState().refreshHealth(), 2500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            void setUpload(file);
            break;
          }
        }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [setUpload]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const state = useStudio.getState();
      const key = event.key.toLowerCase();
      if (key === "g") {
        if (state.upload?.preprocessId && state.health?.engine.state === "ready" && !state.generating) {
          event.preventDefault();
          void state.generate();
        }
      } else if (key === "m") {
        if (state.activeJob) {
          event.preventDefault();
          state.setViewerMode(state.viewerMode === "mesh" ? "splats" : "mesh");
        }
      } else if (key === "r") {
        window.dispatchEvent(new CustomEvent("img23d:reset-view"));
      } else if (key === "escape") {
        state.setSettingsOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!configChecked) return <Splash />;
  if (configMissing) {
    return (
      <div className="bg-app noise h-full w-full">
        <SetupScreen />
        <Toasts />
      </div>
    );
  }

  return (
    <div
      className="bg-app noise relative flex h-full w-full flex-col overflow-hidden"
      onDragEnter={(event) => {
        event.preventDefault();
        if (event.dataTransfer.types.includes("Files")) setDropDepth((depth) => depth + 1);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => {
        event.preventDefault();
        setDropDepth((depth) => Math.max(0, depth - 1));
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDropDepth(() => 0);
        const file = event.dataTransfer.files?.[0];
        if (file && file.type.startsWith("image/")) void setUpload(file);
      }}
    >
      <TopBar />
      <main className="grid min-h-0 flex-1" style={{ gridTemplateColumns: "340px minmax(0, 1fr) 324px" }}>
        <LeftPanel />
        <Viewer />
        <RightPanel />
      </main>
      <StatusBar />
      <SettingsDialog />
      <Toasts />

      {dropActive && (
        <div className="pointer-events-none fixed inset-0 z-[90] flex items-center justify-center bg-accent-950/30 backdrop-blur-[2px]">
          <div className="flex flex-col items-center gap-3 rounded-[22px] border-2 border-dashed border-accent-400/60 bg-ink-950/85 px-12 py-9 shadow-2xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-500/20">
              <ImagePlus size={20} className="text-accent-300" />
            </div>
            <div className="text-[14px] font-medium text-white/90">Drop image to start</div>
            <div className="text-[10.5px] text-white/40">The cutout and generation settings apply automatically</div>
          </div>
        </div>
      )}
    </div>
  );
}
