import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function getRelaunchInfo(): Promise<{ exe: string; cwd: string } | null> {
  if (!isTauriRuntime()) return null;
  try {
    const res = await invoke<[string, string] | null>("get_relaunch_info");
    if (!res) return null;
    return { exe: res[0], cwd: res[1] };
  } catch {
    return null;
  }
}

export async function toggleFullscreen(): Promise<boolean> {
  if (isTauriRuntime()) {
    const win = getCurrentWindow();
    const current = await win.isFullscreen();
    const next = !current;
    await win.setFullscreen(next);
    return next;
  }

  if (typeof document !== "undefined") {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
      return true;
    } else {
      await document.exitFullscreen?.();
      return false;
    }
  }
  return false;
}

export async function minimizeForGameplay(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().minimize();
  } catch {
    // Ignore if window state cannot be minimized
  }
}

export async function restoreAfterGameplay(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentWindow();
    await win.unminimize();
    await win.show();
    await win.setFocus();
  } catch {
    // Ignore window focus errors
  }
}

export async function exitDesktopApp(): Promise<void> {
  if (isTauriRuntime()) {
    await getCurrentWindow().close();
  }
}
