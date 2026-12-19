import { create } from "zustand";
import { api, postSSE } from "./lib/api";
import {
  getAppConfig,
  isTauri,
  restartBackend,
  revealPath,
  saveExport,
} from "./lib/platform";
import type {
  DownloadState,
  Health,
  Job,
  ModelInfo,
  PreprocessOptions,
} from "./lib/types";

export interface UploadState {
  file: File;
  fileName: string;
  dataUrl: string;
  cutoutUrl: string | null;
  croppedBgUrl: string | null;
  preprocessId: string;
  inputFile: string | null;
  previewFile: string | null;
  options: PreprocessOptions;
}

export interface ToastItem {
  id: number;
  kind: "info" | "success" | "error";
  text: string;
  action?: { label: string; run: () => void };
}

export interface GenOverrides {
  steps: number | null;
  mode: string | null;
  method: string | null;
  cfg: number | null;
}

export interface ProgressState {
  stage: string;
  message?: string;
  pct: number;
}

export const DEFAULT_PREPROCESS: PreprocessOptions = {
  removeBg: true,
  crop: true,
  keepAxis: true,
  alphaPower: 1,
  alphaSharpness: 1,
  decontaminate: false,
};

const EMPTY_GEN: GenOverrides = { steps: null, mode: null, method: null, cfg: null };
const GEN_STORAGE_PREFIX = "img23d.gen.";

function loadGen(modelId: string | null): GenOverrides {
  if (!modelId) return EMPTY_GEN;
  try {
    const raw = window.localStorage.getItem(GEN_STORAGE_PREFIX + modelId);
    if (!raw) return EMPTY_GEN;
    const parsed = JSON.parse(raw) as Partial<GenOverrides>;
    return {
      steps: typeof parsed.steps === "number" ? parsed.steps : null,
      mode: typeof parsed.mode === "string" ? parsed.mode : null,
      method: typeof parsed.method === "string" ? parsed.method : null,
      cfg: typeof parsed.cfg === "number" ? parsed.cfg : null,
    };
  } catch {
    return EMPTY_GEN;
  }
}

function saveGen(modelId: string | null, gen: GenOverrides) {
  if (!modelId) return;
  try {
    window.localStorage.setItem(GEN_STORAGE_PREFIX + modelId, JSON.stringify(gen));
  } catch {
    // storage unavailable; settings just won't persist
  }
}

function clearGen(modelId: string | null) {
  if (!modelId) return;
  try {
    window.localStorage.removeItem(GEN_STORAGE_PREFIX + modelId);
  } catch {
    // ignore
  }
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("could not read file"));
    reader.readAsDataURL(file);
  });
}

interface StudioState {
  configChecked: boolean;
  configMissing: boolean;
  backendOnline: boolean;
  health: Health | null;
  settingsOpen: boolean;
  upload: UploadState | null;
  preprocessing: boolean;
  generating: boolean;
  progress: ProgressState | null;
  meshing: boolean;
  correcting: boolean;
  exporting: boolean;
  activeJob: Job | null;
  viewerMode: "splats" | "mesh";
  history: Job[];
  toasts: ToastItem[];
  downloads: Record<string, DownloadState>;
  gen: GenOverrides;
  genModelId: string | null;
  dropDepth: number;

  init: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  refreshHistory: () => Promise<void>;
  setSettingsOpen: (open: boolean) => void;
  setUpload: (file: File) => Promise<void>;
  runPreprocess: (file: File, options: PreprocessOptions) => Promise<void>;
  updateUploadOptions: (patch: Partial<PreprocessOptions>) => Promise<void>;
  clearUpload: () => void;
  setGen: (patch: Partial<GenOverrides>) => void;
  generate: () => Promise<void>;
  extractMesh: () => Promise<void>;
  applyCorrections: (ops: Record<string, unknown>[]) => Promise<void>;
  activateVersion: (versionId: string) => Promise<void>;
  exportArtifact: (format: string, versionId?: string | null) => Promise<void>;
  loadJob: (job: Job) => void;
  deleteJob: (jobId: string) => Promise<void>;
  switchModel: (modelId: string, device?: string | null, rembgModel?: string | null) => Promise<void>;
  downloadModel: (modelId: string) => Promise<void>;
  setViewerMode: (mode: "splats" | "mesh") => void;
  addToast: (toast: Omit<ToastItem, "id">) => void;
  dismissToast: (id: number) => void;
  retryBackend: () => Promise<void>;
  setDropDepth: (updater: (depth: number) => number) => void;
  resetGenDefaults: () => void;
}

let toastSeq = 1;
let preprocessDebounce: number | undefined;

export const useStudio = create<StudioState>((set, get) => ({
  configChecked: false,
  configMissing: false,
  backendOnline: false,
  health: null,
  settingsOpen: false,
  upload: null,
  preprocessing: false,
  generating: false,
  progress: null,
  meshing: false,
  correcting: false,
  exporting: false,
  activeJob: null,
  viewerMode: "splats",
  history: [],
  toasts: [],
  downloads: {},
  gen: EMPTY_GEN,
  genModelId: null,
  dropDepth: 0,

  async init() {
    const config = await getAppConfig();
    set({ configChecked: true, configMissing: isTauri && config === null });
    await Promise.all([get().refreshHealth(), get().refreshHistory()]);
    const state = get();
    if (!state.activeJob && state.history.length) {
      state.loadJob(state.history[0]);
    }
  },

  async refreshHealth() {
    try {
      const health = await api.health();
      const activeId = health.engine.model_id ?? health.active_model ?? null;
      set((state) => {
        if (activeId === state.genModelId) return { health, backendOnline: true };
        // Model changed (engine restart/switch): restore the settings remembered for it.
        return { health, backendOnline: true, genModelId: activeId, gen: loadGen(activeId) };
      });
    } catch {
      set({ backendOnline: false });
    }
  },

  async refreshHistory() {
    try {
      const result = await api.jobs();
      set({ history: result.jobs });
    } catch {
      // backend offline; the status bar surfaces it
    }
  },

  setSettingsOpen(open) {
    set({ settingsOpen: open });
  },

  async setUpload(file) {
    const options = get().upload?.options ?? { ...DEFAULT_PREPROCESS };
    await get().runPreprocess(file, options);
  },

  async updateUploadOptions(patch) {
    const upload = get().upload;
    if (!upload) return;
    const options = { ...upload.options, ...patch };
    set({ upload: { ...upload, options } });
    if (preprocessDebounce) window.clearTimeout(preprocessDebounce);
    preprocessDebounce = window.setTimeout(() => {
      void get().runPreprocess(upload.file, options);
    }, 350);
  },

  async runPreprocess(file, options) {
    set({ preprocessing: true });
    try {
      const dataUrl = await readDataUrl(file);
      const result = await api.preprocess(file, options);
      set({
        upload: {
          file,
          fileName: file.name,
          dataUrl,
          cutoutUrl: result.image_base64 ? `data:image/png;base64,${result.image_base64}` : dataUrl,
          croppedBgUrl: result.cropped_with_bg_base64
            ? `data:image/png;base64,${result.cropped_with_bg_base64}`
            : null,
          preprocessId: result.preprocess_id,
          inputFile: result.input_file,
          previewFile: result.preview_file,
          options,
        },
        preprocessing: false,
      });
    } catch (error) {
      set({ preprocessing: false });
      get().addToast({ kind: "error", text: `Could not prepare image: ${error}` });
    }
  },

  clearUpload() {
    set({ upload: null });
  },

  setGen(patch) {
    const state = get();
    const next = { ...state.gen, ...patch };
    set({ gen: next });
    saveGen(state.genModelId, next);
  },

  resetGenDefaults() {
    const state = get();
    clearGen(state.genModelId);
    set({ gen: EMPTY_GEN });
  },

  async generate() {
    const { upload, health, gen } = get();
    if (!upload || !upload.preprocessId) {
      get().addToast({ kind: "error", text: "Add an image first" });
      return;
    }
    if (!health || health.engine.state !== "ready") {
      get().addToast({ kind: "error", text: "The engine is still starting" });
      return;
    }
    const model: ModelInfo | undefined =
      health.models.find((item) => item.id === health.engine.model_id) ??
      health.models.find((item) => item.id === health.active_model);
    const steps = gen.steps ?? model?.default_steps ?? 1;
    const mode = gen.mode ?? model?.default_mode ?? "meanflow";
    const method = gen.method ?? model?.default_method ?? "euler";
    const cfg = gen.cfg ?? model?.default_cfg ?? 3;

    set({
      generating: true,
      progress: { stage: "prepare", pct: 0, message: "Preparing conditioning image…" },
    });
    try {
      await postSSE(
        "/api/generate",
        {
          preprocess_id: upload.preprocessId,
          steps,
          cfg,
          mode,
          method,
          input_file: upload.inputFile,
          preview_file: upload.previewFile,
          preprocess: upload.options,
        },
        (event) => {
          if (event.type === "progress") {
            set({
              progress: {
                stage: event.step ?? "working",
                message: event.message,
                pct: typeof event.progress === "number" ? event.progress : 0,
              },
            });
          } else if (event.type === "job" && event.job) {
            set({ activeJob: event.job, viewerMode: "splats" });
            void get().refreshHistory();
          } else if (event.type === "ply_ready" && event.job) {
            set({ activeJob: event.job });
            void get().refreshHistory();
          } else if (event.type === "error") {
            get().addToast({ kind: "error", text: event.message ?? "Generation failed" });
          }
        },
      );
      get().addToast({ kind: "success", text: "3D model generated" });
    } catch (error) {
      get().addToast({ kind: "error", text: `Generation failed: ${error}` });
    } finally {
      set({ generating: false, progress: null });
    }
  },

  async extractMesh() {
    const job = get().activeJob;
    const health = get().health;
    if (!job) return;
    if (!health || health.engine.state !== "ready") {
      get().addToast({ kind: "error", text: "The engine is still starting" });
      return;
    }
    set({ meshing: true, progress: { stage: "mesh", pct: 0, message: "Decoding SDF mesh…" } });
    try {
      await postSSE(`/api/jobs/${job.id}/mesh`, { colour: "gaussians" }, (event) => {
        if (event.type === "progress") {
          set({
            progress: {
              stage: "mesh",
              pct: typeof event.progress === "number" ? event.progress : 0,
              message: event.message,
            },
          });
        } else if (event.type === "mesh" && event.job) {
          set({ activeJob: event.job, viewerMode: "mesh" });
          void get().refreshHistory();
          get().addToast({ kind: "success", text: "Mesh extracted" });
        } else if (event.type === "error") {
          get().addToast({ kind: "error", text: event.message ?? "Mesh extraction failed" });
        }
      });
    } catch (error) {
      get().addToast({ kind: "error", text: `Mesh extraction failed: ${error}` });
    } finally {
      set({ meshing: false, progress: null });
    }
  },

  async applyCorrections(ops) {
    const job = get().activeJob;
    if (!job) return;
    set({ correcting: true });
    try {
      const result = await api.correct(job.id, ops);
      set({ activeJob: result.job, viewerMode: "mesh" });
      void get().refreshHistory();
      get().addToast({ kind: "success", text: "Mesh updated" });
    } catch (error) {
      get().addToast({ kind: "error", text: `Correction failed: ${error}` });
    } finally {
      set({ correcting: false });
    }
  },

  async activateVersion(versionId) {
    const job = get().activeJob;
    if (!job) return;
    try {
      const result = await api.activateVersion(job.id, versionId);
      set({ activeJob: result.job, viewerMode: "mesh" });
      void get().refreshHistory();
    } catch (error) {
      get().addToast({ kind: "error", text: `Could not switch version: ${error}` });
    }
  },

  async exportArtifact(format, versionId) {
    const job = get().activeJob;
    if (!job) return;
    set({ exporting: true });
    try {
      const info = await api.exportArtifact(job.id, format, versionId);
      const saved = await saveExport(info);
      if (saved) {
        get().addToast({
          kind: "success",
          text: `Saved ${info.filename}`,
          action: { label: "Show in folder", run: () => void revealPath(saved) },
        });
      } else {
        get().addToast({ kind: "success", text: `Exported ${info.filename}` });
      }
    } catch (error) {
      get().addToast({ kind: "error", text: `Export failed: ${error}` });
    } finally {
      set({ exporting: false });
    }
  },

  loadJob(job) {
    set({ activeJob: job, viewerMode: job.spz_file ? "splats" : "mesh" });
  },

  async deleteJob(jobId) {
    try {
      await api.deleteJob(jobId);
      set((state) => ({
        history: state.history.filter((job) => job.id !== jobId),
        activeJob: state.activeJob?.id === jobId ? null : state.activeJob,
      }));
    } catch (error) {
      get().addToast({ kind: "error", text: `Could not delete: ${error}` });
    }
  },

  async switchModel(modelId, device, rembgModel) {
    try {
      await api.setEngine(modelId, device ?? null, rembgModel ?? null);
      set({ settingsOpen: false, gen: loadGen(modelId) });
      get().addToast({ kind: "info", text: "Switching model — restarting the engine…" });
      setTimeout(() => void get().refreshHealth(), 800);
    } catch (error) {
      get().addToast({ kind: "error", text: `Could not switch model: ${error}` });
    }
  },

  async downloadModel(modelId) {
    set({
      downloads: {
        ...get().downloads,
        [modelId]: { pct: 0, received: 0, total: 0, status: "downloading" },
      },
    });
    try {
      await postSSE(`/api/models/${modelId}/download`, {}, (event) => {
        if (event.type === "progress") {
          set({
            downloads: {
              ...get().downloads,
              [modelId]: {
                pct: event.pct ?? 0,
                received: event.received ?? 0,
                total: event.total ?? 0,
                status: "downloading",
              },
            },
          });
        } else if (event.type === "complete") {
          set({
            downloads: {
              ...get().downloads,
              [modelId]: { pct: 100, received: event.received ?? 0, total: event.total ?? 0, status: "done" },
            },
          });
          void get().refreshHealth();
          get().addToast({ kind: "success", text: "Model downloaded" });
        } else if (event.type === "error") {
          set({
            downloads: {
              ...get().downloads,
              [modelId]: {
                pct: 0,
                received: 0,
                total: 0,
                status: "error",
                error: event.error ?? event.message,
              },
            },
          });
          get().addToast({ kind: "error", text: event.error ?? event.message ?? "Download failed" });
        }
      });
    } catch (error) {
      get().addToast({ kind: "error", text: `Download failed: ${error}` });
    }
  },

  setViewerMode(mode) {
    set({ viewerMode: mode });
  },

  addToast(toast) {
    const id = toastSeq++;
    set((state) => ({ toasts: [...state.toasts.slice(-4), { ...toast, id }] }));
    window.setTimeout(() => get().dismissToast(id), 5200);
  },

  dismissToast(id) {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },

  async retryBackend() {
    try {
      if (isTauri) await restartBackend();
    } finally {
      setTimeout(() => void get().refreshHealth(), 1200);
    }
  },

  setDropDepth(updater) {
    set((state) => ({ dropDepth: updater(state.dropDepth) }));
  },
}));

