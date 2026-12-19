import { Sparkles } from "lucide-react";
import { useStudio } from "../store";
import { formatBytes } from "../lib/format";
import { Kbd, Select, Slider, Spinner } from "./ui";

export function GenerationSettings() {
  const health = useStudio((state) => state.health);
  const upload = useStudio((state) => state.upload);
  const generating = useStudio((state) => state.generating);
  const gen = useStudio((state) => state.gen);
  const setGen = useStudio((state) => state.setGen);
  const generate = useStudio((state) => state.generate);
  const resetGenDefaults = useStudio((state) => state.resetGenDefaults);

  const engineReady = health?.engine.state === "ready";
  const model =
    health?.models.find((item) => item.id === health.engine.model_id) ??
    health?.models.find((item) => item.id === health.active_model);

  const steps = gen.steps ?? model?.default_steps ?? 1;
  const mode = gen.mode ?? model?.default_mode ?? "meanflow";
  const method = gen.method ?? model?.default_method ?? "euler";
  const cfg = gen.cfg ?? model?.default_cfg ?? 3;
  const isFlow = mode === "flow_matching";
  const canGenerate = Boolean(upload?.preprocessId) && engineReady && !generating;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="label">Generation</span>
        <button
          onClick={resetGenDefaults}
          title="Reset to the checkpoint's defaults. Your changes are remembered per model."
          className="text-[10.5px] text-white/35 transition-colors hover:text-white/70"
        >
          Reset
        </button>
      </div>

      {model && (
        <div className="flex items-center justify-between rounded-[10px] border border-white/[0.05] bg-black/20 px-2.5 py-2">
          <div className="min-w-0">
            <div className="truncate text-[11.5px] font-medium text-white/85">{model.name}</div>
            <div className="text-[10px] text-white/35">
              {model.quality} · {model.speed}
            </div>
          </div>
          <span className="chip">{formatBytes(model.size_bytes)}</span>
        </div>
      )}

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[10.5px] text-white/45">Steps</span>
          <span className="font-mono text-[10.5px] text-white/60">{steps}</span>
        </div>
        <Slider value={steps} min={1} max={25} step={1} onChange={(value) => setGen({ steps: value })} />
      </div>

      <div>
        <div className="mb-1.5 text-[10.5px] text-white/45">Sampling mode</div>
        <Select
          value={mode}
          onChange={(value) => setGen({ mode: value })}
          options={[
            { value: "meanflow", label: "Mean flow" },
            { value: "flow_matching", label: "Flow matching" },
            { value: "meanflow_noema", label: "Mean flow · no EMA" },
          ]}
        />
      </div>

      {isFlow && (
        <>
          <div>
            <div className="mb-1.5 text-[10.5px] text-white/45">ODE solver</div>
            <Select
              value={method}
              onChange={(value) => setGen({ method: value })}
              options={[
                { value: "heun", label: "Heun (accurate)" },
                { value: "euler", label: "Euler (fast)" },
              ]}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10.5px] text-white/45">Guidance (CFG)</span>
              <span className="font-mono text-[10.5px] text-white/60">{cfg.toFixed(1)}</span>
            </div>
            <Slider value={cfg} min={0} max={10} step={0.5} onChange={(value) => setGen({ cfg: value })} />
          </div>
        </>
      )}

      <button
        onClick={() => void generate()}
        disabled={!canGenerate}
        className="btn btn-primary h-11 w-full gap-2 text-[13px]"
      >
        {generating ? (
          <>
            <Spinner size={14} />
            Generating…
          </>
        ) : (
          <>
            <Sparkles size={15} />
            Generate 3D model
            <span className="ml-1 opacity-60">
              <Kbd>G</Kbd>
            </span>
          </>
        )}
      </button>

      {isFlow && steps <= 4 && (
        <p className="text-[10px] leading-relaxed text-warn-400/70">
          Tip: for people, 10 steps + Heun usually gives cleaner results than the 4-step default.
        </p>
      )}

      <p className="text-[10px] leading-relaxed text-white/30">
        {!engineReady
          ? health?.engine.state === "starting"
            ? "Engine is warming up. The first start downloads ~8 GB of weights."
            : "Start the engine from Settings to generate."
          : upload?.preprocessId
            ? `${steps} step${steps > 1 ? "s" : ""} · ${
                isFlow ? `${method} · CFG ${cfg.toFixed(1)}` : "mean flow"
              }`
            : "Add an image to enable generation."}
      </p>
    </div>
  );
}
