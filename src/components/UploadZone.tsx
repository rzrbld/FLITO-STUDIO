import { useRef, useState } from "react";
import { ChevronDown, ImagePlus, RefreshCw, SlidersHorizontal, Trash2 } from "lucide-react";
import { useStudio } from "../store";
import { Slider, Spinner, Switch } from "./ui";

export function UploadZone() {
  const upload = useStudio((state) => state.upload);
  const preprocessing = useStudio((state) => state.preprocessing);
  const setUpload = useStudio((state) => state.setUpload);
  const updateUploadOptions = useStudio((state) => state.updateUploadOptions);
  const clearUpload = useStudio((state) => state.clearUpload);
  const [advanced, setAdvanced] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  if (!upload) {
    return (
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="group relative flex w-full flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-white/[0.14] bg-white/[0.015] px-4 py-8 text-center transition-colors hover:border-accent-500/45 hover:bg-accent-500/[0.045]"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-white/[0.05] ring-1 ring-white/[0.09] transition-transform duration-200 group-hover:scale-105">
          <ImagePlus size={19} className="text-white/60" />
        </div>
        <div className="text-[12.5px] font-medium text-white/80">Drop an image or click to browse</div>
        <div className="text-[10.5px] text-white/35">PNG · JPG · WEBP · paste with Ctrl+V</div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void setUpload(file);
            event.target.value = "";
          }}
        />
      </button>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="checker relative overflow-hidden rounded-[14px] border border-white/[0.08]">
        <img
          src={showOriginal ? upload.dataUrl : (upload.cutoutUrl ?? upload.dataUrl)}
          alt={upload.fileName}
          draggable={false}
          className="mx-auto max-h-44 w-full object-contain p-1"
        />
        {preprocessing && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-[2px]">
            <div className="flex items-center gap-2 rounded-full bg-ink-900/95 px-3 py-1.5 text-[11px] text-white/80 ring-1 ring-white/10">
              <Spinner size={12} />
              {upload.options.removeBg ? "Cutting out background…" : "Preparing image…"}
            </div>
          </div>
        )}
        <div className="absolute top-2 left-2 flex max-w-[70%]">
          <span className="truncate rounded-full bg-black/55 px-2 py-0.5 text-[10px] text-white/75 backdrop-blur">
            {upload.fileName}
          </span>
        </div>
        <div className="absolute right-2 bottom-2 flex gap-1">
          <button
            onClick={() => setShowOriginal((value) => !value)}
            className="rounded-full bg-black/55 px-2 py-1 text-[10px] text-white/75 backdrop-blur transition-colors hover:bg-black/75 hover:text-white"
          >
            {showOriginal ? "Show cutout" : "Show original"}
          </button>
          <button
            onClick={() => inputRef.current?.click()}
            className="flex items-center gap-1 rounded-full bg-black/55 px-2 py-1 text-[10px] text-white/75 backdrop-blur transition-colors hover:bg-black/75 hover:text-white"
          >
            <RefreshCw size={9} />
            Replace
          </button>
          <button
            onClick={clearUpload}
            title="Remove image"
            className="flex items-center rounded-full bg-black/55 px-2 py-1 text-[10px] text-white/75 backdrop-blur transition-colors hover:bg-err-400/25 hover:text-err-400"
          >
            <Trash2 size={9} />
          </button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void setUpload(file);
            event.target.value = "";
          }}
        />
      </div>

      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2">
          <Switch
            checked={upload.options.removeBg}
            disabled={preprocessing}
            onChange={(value) => void updateUploadOptions({ removeBg: value })}
          />
          <span className="text-[11.5px] text-white/70">Cut out background</span>
        </label>
        <label className="flex items-center gap-2">
          <Switch
            checked={upload.options.crop}
            disabled={preprocessing}
            onChange={(value) => void updateUploadOptions({ crop: value })}
          />
          <span className="text-[11.5px] text-white/70">Crop to object</span>
        </label>
      </div>

      <button
        onClick={() => setAdvanced((value) => !value)}
        className="flex items-center gap-1 text-[10.5px] text-white/40 transition-colors hover:text-white/70"
      >
        <SlidersHorizontal size={11} />
        Advanced
        <ChevronDown size={11} className={`transition-transform ${advanced ? "rotate-180" : ""}`} />
      </button>

      {advanced && (
        <div className="space-y-2.5 rounded-[10px] border border-white/[0.05] bg-black/20 p-2.5">
          <div>
            <div className="mb-1 text-[10px] text-white/40">Alpha edge power</div>
            <Slider
              value={upload.options.alphaPower}
              min={0.2}
              max={3}
              step={0.1}
              onChange={(value) => void updateUploadOptions({ alphaPower: value })}
            />
          </div>
          <div>
            <div className="mb-1 text-[10px] text-white/40">Alpha sharpness</div>
            <Slider
              value={upload.options.alphaSharpness}
              min={0.2}
              max={3}
              step={0.1}
              onChange={(value) => void updateUploadOptions({ alphaSharpness: value })}
            />
          </div>
          <label className="flex items-center justify-between">
            <span className="text-[10.5px] text-white/55">Keep optical axis</span>
            <Switch
              checked={upload.options.keepAxis}
              disabled={preprocessing}
              onChange={(value) => void updateUploadOptions({ keepAxis: value })}
            />
          </label>
          <label className="flex items-center justify-between">
            <span className="text-[10.5px] text-white/55">Decontaminate colours</span>
            <Switch
              checked={upload.options.decontaminate}
              disabled={preprocessing}
              onChange={(value) => void updateUploadOptions({ decontaminate: value })}
            />
          </label>
        </div>
      )}
    </div>
  );
}
