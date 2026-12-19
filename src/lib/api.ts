import type {
  DevicesResponse,
  EngineEvent,
  ExportInfo,
  Health,
  Job,
  MeshVersion,
  PreprocessOptions,
  PreprocessResult,
} from "./types";

const isTauriRuntime = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
// Desktop shell: the backend is a sidecar on a fixed port. Web/Docker: same origin.
const API = (import.meta.env.VITE_API_URL as string | undefined) ?? (isTauriRuntime ? "http://127.0.0.1:7317" : "");

export { API };

async function parseJson<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const data = await response.json();
      if (data && typeof data.detail === "string") detail = data.detail;
    } catch {
      // keep status text
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export const api = {
  health: (): Promise<Health> => fetch(`${API}/api/health`).then(parseJson<Health>),
  devices: (): Promise<DevicesResponse> => fetch(`${API}/api/devices`).then(parseJson<DevicesResponse>),
  refreshDevices: (): Promise<{ ok: boolean }> =>
    fetch(`${API}/api/devices/refresh`, { method: "POST" }).then(parseJson<{ ok: boolean }>),
  engineLogs: (): Promise<{ lines: string[] }> =>
    fetch(`${API}/api/engine/logs`).then(parseJson<{ lines: string[] }>),
  jobs: (): Promise<{ jobs: Job[] }> => fetch(`${API}/api/jobs`).then(parseJson<{ jobs: Job[] }>),
  deleteJob: (jobId: string): Promise<{ ok: boolean }> =>
    fetch(`${API}/api/jobs/${jobId}`, { method: "DELETE" }).then(parseJson<{ ok: boolean }>),
  setEngine: (modelId: string, device?: string | null, rembgModel?: string | null): Promise<{ ok: boolean }> =>
    fetch(`${API}/api/engine`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model_id: modelId, device, rembg_model: rembgModel }),
    }).then(parseJson<{ ok: boolean }>),
  correct: (jobId: string, ops: Record<string, unknown>[]): Promise<{ version: MeshVersion; job: Job }> =>
    fetch(`${API}/api/jobs/${jobId}/correct`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ops }),
    }).then(parseJson<{ version: MeshVersion; job: Job }>),
  activateVersion: (jobId: string, versionId: string): Promise<{ job: Job }> =>
    fetch(`${API}/api/jobs/${jobId}/versions/${versionId}/activate`, { method: "POST" }).then(
      parseJson<{ job: Job }>,
    ),
  exportArtifact: (jobId: string, format: string, versionId?: string | null): Promise<ExportInfo> =>
    fetch(`${API}/api/jobs/${jobId}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ format, version_id: versionId ?? null }),
    }).then(parseJson<ExportInfo>),
  preprocess: (file: File, options: PreprocessOptions): Promise<PreprocessResult> => {
    const form = new FormData();
    form.append("image", file, file.name);
    form.append("remove_bg", String(options.removeBg));
    form.append("crop", String(options.crop));
    form.append("keep_optical_axis", String(options.keepAxis));
    form.append("alpha_power", String(options.alphaPower));
    form.append("alpha_sharpness", String(options.alphaSharpness));
    form.append("decontaminate", String(options.decontaminate));
    return fetch(`${API}/api/preprocess`, { method: "POST", body: form }).then(parseJson<PreprocessResult>);
  },
};

export function fileUrl(jobId: string, filename: string | null | undefined): string | null {
  if (!filename) return null;
  return `${API}/api/files/${jobId}/${filename.split("/").pop()}`;
}

export async function postSSE(
  path: string,
  body: unknown,
  onEvent: (event: EngineEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const isForm = body instanceof FormData;
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    body: isForm ? body : JSON.stringify(body ?? {}),
    headers: isForm ? undefined : { "Content-Type": "application/json" },
    signal,
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const data = await response.json();
      if (data && typeof data.detail === "string") detail = data.detail;
    } catch {
      // keep status text
    }
    throw new Error(detail);
  }
  if (!response.body) throw new Error("engine returned an empty stream");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      for (const line of chunk.split("\n")) {
        if (!line.startsWith("data: ")) continue;
        try {
          onEvent(JSON.parse(line.slice(6)) as EngineEvent);
        } catch {
          // ignore malformed events
        }
      }
    }
  }
}
