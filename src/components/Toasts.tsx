import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useStudio } from "../store";

export function Toasts() {
  const toasts = useStudio((state) => state.toasts);
  const dismiss = useStudio((state) => state.dismissToast);

  return (
    <div className="pointer-events-none fixed right-4 bottom-9 z-[100] flex w-[320px] flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto animate-float-in flex items-start gap-2.5 rounded-[12px] border border-white/[0.08] bg-ink-900/95 p-3 shadow-[0_18px_40px_-16px_rgba(0,0,0,0.9)] backdrop-blur"
        >
          <span className="mt-0.5 shrink-0">
            {toast.kind === "success" ? (
              <CircleCheck size={14} className="text-ok-400" />
            ) : toast.kind === "error" ? (
              <CircleAlert size={14} className="text-err-400" />
            ) : (
              <Info size={14} className="text-accent-400" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[11.5px] leading-snug text-white/85">{toast.text}</div>
            {toast.action && (
              <button
                onClick={() => {
                  toast.action?.run();
                  dismiss(toast.id);
                }}
                className="mt-1.5 text-[10.5px] font-medium text-accent-300 transition-colors hover:text-accent-300/75"
              >
                {toast.action.label}
              </button>
            )}
          </div>
          <button
            onClick={() => dismiss(toast.id)}
            className="shrink-0 text-white/25 transition-colors hover:text-white/70"
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}
