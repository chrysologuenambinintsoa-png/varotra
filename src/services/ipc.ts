// Accès typé au backend Rust via Tauri invoke.
// Les erreurs backend arrivent sous la forme "CODE|message traduisible".
import { invoke as tauriInvoke } from "@tauri-apps/api/core";

export class VarotraError extends Error {
  code: string;
  message: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.message = message;
  }
}

function parseError(raw: unknown): VarotraError {
  if (typeof raw === "string") {
    const idx = raw.indexOf("|");
    if (idx > 0) {
      return new VarotraError(raw.slice(0, idx), raw.slice(idx + 1));
    }
    return new VarotraError("INTERNAL", raw);
  }
  if (raw instanceof Error) {
    return new VarotraError("INTERNAL", raw.message);
  }
  return new VarotraError("INTERNAL", String(raw));
}

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await tauriInvoke<T>(cmd, args ?? {});
  } catch (raw) {
    throw parseError(raw);
  }
}

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
