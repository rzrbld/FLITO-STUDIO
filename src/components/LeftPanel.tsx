import { useStudio } from "../store";
import { UploadZone } from "./UploadZone";
import { GenerationSettings } from "./GenerationSettings";
import { HistoryPanel } from "./HistoryPanel";

export function LeftPanel() {
  const upload = useStudio((state) => state.upload);
  const clearUpload = useStudio((state) => state.clearUpload);

  return (
    <aside className="flex h-full min-h-0 flex-col border-r border-white/[0.06] bg-ink-950/30">
      <div className="shrink-0 space-y-4 overflow-y-auto p-3.5 pb-2.5">
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="label">Input</span>
            {upload && (
              <button
                onClick={clearUpload}
                className="text-[10.5px] text-white/35 transition-colors hover:text-white/70"
              >
                Clear
              </button>
            )}
          </div>
          <UploadZone />
        </section>
        <section>
          <GenerationSettings />
        </section>
      </div>
      <div className="mx-3.5 divider" />
      <HistoryPanel />
    </aside>
  );
}
