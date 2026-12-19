import { RefreshCw } from "lucide-react";
import { useStudio } from "../store";

function stateDot(state: string | undefined): { dot: string; label: string } {
  switch (state) {
    case "ready":
      return { dot: "bg-ok-400", label: "Engine ready" };
    case "starting":
      return { dot: "bg-warn-400", label: "Engine starting" };
    case "error":
      return { dot: "bg-err-400", label: "Engine error" };
    default:
      return { dot: "bg-white/25", label: "Engine stopped" };
  }
}

export function StatusBar() {
  const health = useStudio((state) => state.health);
  const backendOnline = useStudio((state) => state.backendOnline);
  const retryBackend = useStudio((state) => state.retryBackend);
  const engine = health?.engine;
  const presentation = stateDot(engine?.state);
  const device = health?.devices?.devices?.find((item) => item.id === engine?.device);
  const lastLog = engine?.log_tail?.length ? engine.log_tail[engine.log_tail.length - 1] : null;

  return (
    <footer className="flex h-[26px] shrink-0 items-center gap-2 border-t border-white/[0.05] bg-ink-950/80 px-3 text-[10px] text-white/35">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${presentation.dot}`} />
      <span className="text-white/55">{presentation.label}</span>
      {device && (
        <>
          <span className="text-white/15">·</span>
          <span className="max-w-[200px] truncate">{device.name}</span>
        </>
      )}
      {!backendOnline && (
        <button
          onClick={() => void retryBackend()}
          className="ml-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-err-400 transition-colors hover:bg-err-400/10"
        >
          <RefreshCw size={9} />
          Retry
        </button>
      )}
      <span className="mx-1 h-3 w-px bg-white/[0.07]" />
      <span className="min-w-0 flex-1 truncate font-mono text-[9.5px] text-white/25">
        {lastLog ?? (backendOnline ? "Ready" : "Studio backend offline")}
      </span>
      <span className="text-white/20">img23d 0.1.0</span>
    </footer>
  );
}
