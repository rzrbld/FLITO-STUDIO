import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { AppConfig } from "./types";
import { API } from "./api";

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function getAppConfig(): Promise<AppConfig | null> {
  if (!isTauri) return null;
  try {
    return await invoke<AppConfig | null>("get_config");
  } catch {
    return null;
  }
}

export async function envFlag(name: string): Promise<boolean> {
  if (!isTauri) return false;
  try {
    return await invoke<boolean>("env_flag", { name });
  } catch {
    return false;
  }
}

export async function installEngine(archive?: string | null): Promise<void> {
  await invoke("install_engine", { archive: archive ?? null });
}

export async function installSource(): Promise<"archive" | "build"> {
  if (!isTauri) return "build";
  try {
    const value = await invoke<string>("install_source");
    return value === "archive" ? "archive" : "build";
  } catch {
    return "build";
  }
}

export function onInstallEvent(
  kind: "install-log" | "install-done" | "install-error",
  handler: (payload: string) => void,
): Promise<UnlistenFn> | undefined {
  if (!isTauri) return undefined;
  return listen(kind, (event) => {
    const payload = event.payload;
    handler(typeof payload === "string" ? payload : "");
  });
}

export async function saveAppConfig(config: AppConfig): Promise<AppConfig> {
  return invoke<AppConfig>("set_config", { cfg: config });
}

export async function pickDirectory(title: string): Promise<string | null> {
  if (!isTauri) return null;
  const selected = await open({ directory: true, multiple: false, title });
  return typeof selected === "string" ? selected : null;
}

export async function pickSavePath(defaultPath: string): Promise<string | null> {
  if (!isTauri) return null;
  const selected = await save({ defaultPath });
  return selected ?? null;
}

export async function copyFile(src: string, dst: string): Promise<void> {
  await invoke("copy_file", { src, dst });
}

export async function writeDataUrl(path: string, dataUrl: string): Promise<void> {
  await invoke("write_data_url", { path, dataUrl });
}

export async function restartBackend(): Promise<void> {
  await invoke("backend_restart");
}

export async function backendLog(): Promise<string[]> {
  try {
    return await invoke<string[]>("backend_log");
  } catch {
    return [];
  }
}

export async function revealPath(path: string): Promise<void> {
  await invoke("reveal_path", { path });
}

export async function openExternal(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function browserDownload(url: string, filename: string): Promise<void> {
  const response = await fetch(url);
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export async function saveExport(info: {
  path: string;
  filename: string;
  url: string;
}): Promise<string | null> {
  if (!isTauri) {
    await browserDownload(`${API}${info.url}`, info.filename);
    return null;
  }
  const destination = await pickSavePath(info.filename);
  if (!destination) return null;
  await copyFile(info.path, destination);
  return destination;
}
