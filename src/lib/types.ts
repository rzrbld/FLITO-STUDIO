export type EngineState = "stopped" | "starting" | "ready" | "error";

export interface DeviceInfo {
  id: string;
  kind: "cuda" | "xpu" | "mps" | "cpu";
  vendor: string;
  name: string;
  vram_gb: number | null;
  supported: boolean;
  reason: string | null;
}

export interface DevicesResponse {
  ok: boolean;
  probing?: boolean;
  torch?: string | null;
  devices: DeviceInfo[];
  default_device?: string;
  error?: string;
}

export interface ModelInfo {
  id: string;
  name: string;
  file: string;
  quality: string;
  speed: string;
  size_bytes: number;
  size_on_disk?: number;
  description: string;
  downloaded: boolean;
  default_steps: number;
  default_mode: string;
  default_method: string;
  default_cfg: number;
}

export interface EngineStatus {
  state: EngineState;
  model_id: string | null;
  device: string | null;
  engine_model_id: string | null;
  session_id: string | null;
  error: string | null;
  port: number;
  log_tail: string[];
}

export interface Health {
  ok: boolean;
  app: { name: string; version: string };
  runtime: { flito_dir: string; python: string; torch: string | null };
  engine: EngineStatus;
  devices: DevicesResponse;
  models: ModelInfo[];
  tokenizer: { downloaded: boolean };
  active_model: string | null;
}

export interface MeshVersion {
  id: string;
  label: string;
  file: string;
  vertices: number;
  faces: number;
  ops: Record<string, unknown>[];
  created_at: string;
}

export interface Job {
  id: string;
  created_at: string;
  model_id: string;
  model_name: string;
  device: string | null;
  params: { steps?: number; cfg?: number; mode?: string; method?: string };
  preprocess: Record<string, unknown>;
  input_file: string | null;
  preview_file: string | null;
  result_id: string | null;
  engine_model_id: string | null;
  session_id: string | null;
  spz_file: string | null;
  ply_file: string | null;
  spz_size_bytes: number | null;
  ply_size_bytes: number | null;
  timings: Record<string, number>;
  mesh_versions: MeshVersion[];
  active_version: string | null;
  status: string;
  error: string | null;
}

export interface PreprocessOptions {
  removeBg: boolean;
  crop: boolean;
  keepAxis: boolean;
  alphaPower: number;
  alphaSharpness: number;
  decontaminate: boolean;
}

export interface PreprocessResult {
  preprocess_id: string;
  image_base64?: string;
  cropped_with_bg_base64?: string;
  environment_base64?: string;
  preview_file: string | null;
  input_file: string | null;
  options: PreprocessOptions;
}

export interface EngineEvent {
  type: string;
  step?: string;
  progress?: number;
  message?: string;
  job?: Job;
  version?: MeshVersion;
  model_id?: string;
  status?: string;
  pct?: number;
  received?: number;
  total?: number;
  error?: string;
  [key: string]: unknown;
}

export interface ExportInfo {
  path: string;
  filename: string;
  size_bytes: number;
  format: string;
  url: string;
}

export interface AppConfig {
  runtimeDir: string;
  flitoDir: string;
  dataDir: string;
  pixiPath: string;
  pythonPath?: string;
  studioPort: number;
  enginePort: number;
}

export interface DownloadState {
  pct: number;
  received: number;
  total: number;
  status: "downloading" | "done" | "error" | "idle";
  error?: string;
}
