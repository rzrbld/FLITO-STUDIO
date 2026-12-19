import { useState } from "react";
import {
  Boxes,
  Check,
  ChevronDown,
  Cpu,
  Download,
  Settings,
  Sparkles,
} from "lucide-react";
import { useStudio } from "../store";
import { formatBytes } from "../lib/format";
import { Popover } from "./ui";
import type { ModelInfo } from "../lib/types";

function enginePresentation(state: string | undefined): {
  label: string;
  dot: string;
  pulse?: boolean;
} {
  switch (state) {
    case "ready":
      return { label: "Engine ready", dot: "bg-ok-400" };
    case "starting":
      return { label: "Starting engine…", dot: "bg-warn-400", pulse: true };
    case "error":
      return { label: "Engine error", dot: "bg-err-400" };
    default:
      return { label: "Engine stopped", dot: "bg-white/30" };
  }
}

export function TopBar() {
  const health = useStudio((state) => state.health);
  const backendOnline = useStudio((state) => state.backendOnline);
  const settingsOpen = useStudio((state) => state.settingsOpen);
  const setSettingsOpen = useStudio((state) => state.setSettingsOpen);
  const downloads = useStudio((state) => state.downloads);
  const downloadModel = useStudio((state) => state.downloadModel);
  const switchModel = useStudio((state) => state.switchModel);
  const [pickerOpen, setPickerOpen] = useState(false);

  const engine = health?.engine;
  const presentation = enginePresentation(engine?.state);
  const models = health?.models ?? [];
  const activeModelId = engine?.model_id ?? health?.active_model;
  const activeModel = models.find((model) => model.id === activeModelId);
  const devices = health?.devices?.devices ?? [];
  const device = devices.find((item) => item.id === engine?.device);

  return (
    <header className="relative z-40 flex h-[52px] shrink-0 items-center gap-3 border-b border-white/[0.06] bg-ink-950/70 px-3.5 backdrop-blur">
      <div className="flex items-center gap-2.5 pl-0.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-[9px] bg-gradient-to-br from-accent-500 via-accent-600 to-cyan-400 shadow-[0_4px_16px_-4px_rgba(139,92,246,0.7)]">
          <Boxes size={15} className="text-white" strokeWidth={2.2} />
        </div>
        <div className="leading-none">
          <div className="text-[13.5px] font-semibold tracking-tight">img23d</div>
          <div className="mt-[3px] text-[9.5px] font-medium tracking-[0.16em] text-white/35 uppercase">
            FLiTo Studio
          </div>
        </div>
      </div>

      <div className="mx-1 h-5 w-px bg-white/[0.07]" />

      <button
        onClick={() => setSettingsOpen(true)}
        className="group flex h-8 items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.03] px-3 transition-colors hover:border-white/[0.14] hover:bg-white/[0.06]"
      >
        <span className="relative flex h-2 w-2">
          {presentation.pulse && (
            <span
              className={`absolute inline-flex h-full w-full rounded-full ${presentation.dot} opacity-60`}
              style={{ animation: "pulse-dot 1.6s ease-in-out infinite" }}
            />
          )}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${presentation.dot}`} />
        </span>
        <span className="text-[11.5px] font-medium text-white/75">{presentation.label}</span>
      </button>

      <div className="relative">
        <button
          onClick={() => setPickerOpen((open) => !open)}
          className="group flex h-8 items-center gap-2 rounded-full border border-white/[0.07] bg-white/[0.03] px-3 transition-colors hover:border-white/[0.14] hover:bg-white/[0.06]"
        >
          <Sparkles size={12} className="text-accent-400" />
          <span className="max-w-[180px] truncate text-[11.5px] font-medium text-white/80">
            {activeModel?.name ?? "Select model"}
          </span>
          <ChevronDown
            size={12}
            className={`text-white/40 transition-transform ${pickerOpen ? "rotate-180" : ""}`}
          />
        </button>
        <Popover open={pickerOpen} onClose={() => setPickerOpen(false)} className="top-[38px] left-0 w-[330px] p-1.5">
          <div className="px-2.5 pt-1.5 pb-1">
            <div className="label">Models</div>
          </div>
          {models.map((model) => (
            <ModelRow
              key={model.id}
              model={model}
              active={model.id === activeModelId}
              download={downloads[model.id]}
              onUse={() => {
                setPickerOpen(false);
                void switchModel(model.id);
              }}
              onDownload={() => void downloadModel(model.id)}
            />
          ))}
          <div className="mx-2.5 mt-1.5 border-t border-white/[0.06] px-0 pt-1.5 pb-1 text-[10px] leading-relaxed text-white/30">
            Downloads come from huggingface.co/apple/FLiTo. The tokenizer (1.1 GB) downloads with the first model.
          </div>
        </Popover>
      </div>

      <div className="flex-1" />

      <button
        onClick={() => setSettingsOpen(true)}
        title="Hardware settings"
        className="flex h-8 items-center gap-1.5 rounded-full border border-white/[0.06] bg-transparent px-2.5 text-[11px] text-white/50 transition-colors hover:bg-white/[0.05] hover:text-white/80"
      >
        <Cpu size={13} />
        <span className="max-w-[190px] truncate">
          {device?.name ?? (health?.devices?.probing ? "Detecting hardware…" : "No GPU detected")}
        </span>
      </button>

      {!backendOnline && (
        <span className="chip border-err-400/30 bg-err-400/10 text-err-400">
          <span className="h-1.5 w-1.5 rounded-full bg-err-400" />
          Backend offline
        </span>
      )}

      <button
        onClick={() => setSettingsOpen(true)}
        className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
          settingsOpen ? "bg-white/[0.12] text-white" : "text-white/50 hover:bg-white/[0.06] hover:text-white"
        }`}
        title="Settings"
      >
        <Settings size={15} />
      </button>
    </header>
  );
}

function ModelRow({
  model,
  active,
  download,
  onUse,
  onDownload,
}: {
  model: ModelInfo;
  active: boolean;
  download: { pct: number; status: string } | undefined;
  onUse: () => void;
  onDownload: () => void;
}) {
  const downloading = download?.status === "downloading";
  return (
    <div className="group flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 transition-colors hover:bg-white/[0.045]">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[12.5px] font-medium text-white/90">{model.name}</span>
          {active && <Check size={12} className="shrink-0 text-accent-400" />}
        </div>
        <div className="mt-0.5 truncate text-[10.5px] text-white/35">
          {model.quality} · {model.speed} · {formatBytes(model.size_bytes)}
        </div>
        {downloading && (
          <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-accent-500 to-cyan-400 transition-all"
              style={{ width: `${Math.max(3, download?.pct ?? 0)}%` }}
            />
          </div>
        )}
      </div>
      {model.downloaded ? (
        <button
          onClick={onUse}
          disabled={active}
          className="shrink-0 rounded-full border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-[10.5px] font-medium text-white/70 transition-colors hover:bg-white/[0.12] hover:text-white disabled:cursor-default disabled:opacity-35"
        >
          {active ? "Active" : "Use"}
        </button>
      ) : (
        <button
          onClick={onDownload}
          disabled={downloading}
          className="flex shrink-0 items-center gap-1 rounded-full border border-accent-500/40 bg-accent-500/15 px-2.5 py-1 text-[10.5px] font-medium text-accent-300 transition-colors hover:bg-accent-500/25 disabled:opacity-60"
        >
          <Download size={10} />
          {downloading ? `${download?.pct ?? 0}%` : "Download"}
        </button>
      )}
    </div>
  );
}
