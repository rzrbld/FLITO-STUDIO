import { Boxes, Cuboid, Trash2 } from "lucide-react";
import { useStudio } from "../store";
import { fileUrl } from "../lib/api";
import { formatNumber, relativeTime } from "../lib/format";
import type { Job } from "../lib/types";

export function HistoryPanel() {
  const history = useStudio((state) => state.history);
  const activeJob = useStudio((state) => state.activeJob);
  const loadJob = useStudio((state) => state.loadJob);
  const deleteJob = useStudio((state) => state.deleteJob);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-3.5 pt-3.5 pb-1.5">
        <span className="label">Recent</span>
        <span className="text-[10px] text-white/30">{history.length}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {history.length === 0 ? (
          <div className="px-2 py-5 text-center text-[11px] leading-relaxed text-white/25">
            Your generations will appear here.
          </div>
        ) : (
          <div className="space-y-1">
            {history.map((job) => (
              <HistoryItem
                key={job.id}
                job={job}
                active={activeJob?.id === job.id}
                onLoad={() => loadJob(job)}
                onDelete={() => void deleteJob(job.id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function HistoryItem({
  job,
  active,
  onLoad,
  onDelete,
}: {
  job: Job;
  active: boolean;
  onLoad: () => void;
  onDelete: () => void;
}) {
  const thumb = fileUrl(job.id, job.preview_file ?? job.input_file);
  const version = job.mesh_versions.find((item) => item.id === job.active_version);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onLoad}
      onKeyDown={(event) => {
        if (event.key === "Enter") onLoad();
      }}
      className={`group flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] border px-2 py-1.5 text-left transition-colors ${
        active
          ? "border-accent-500/30 bg-accent-500/[0.09]"
          : "border-transparent hover:bg-white/[0.045]"
      }`}
    >
      <div className="checker flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-white/[0.07] bg-black/30">
        {thumb ? (
          <img src={thumb} alt="" className="h-full w-full object-contain" draggable={false} />
        ) : (
          <Boxes size={14} className="text-white/30" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11.5px] font-medium text-white/85">{job.model_name}</div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-white/35">
          <span>{relativeTime(job.created_at)}</span>
          {version && (
            <>
              <span className="text-white/20">·</span>
              <span className="flex items-center gap-0.5">
                <Cuboid size={8} />
                {formatNumber(version.faces)}
              </span>
            </>
          )}
        </div>
      </div>
      <button
        onClick={(event) => {
          event.stopPropagation();
          onDelete();
        }}
        title="Delete"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-white/0 transition-colors hover:bg-err-400/15 hover:text-err-400 group-hover:text-white/35"
      >
        <Trash2 size={11} />
      </button>
    </div>
  );
}
