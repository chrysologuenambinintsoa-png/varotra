export const AUTO_LOCK_TIMEOUT_SECONDS = [0, 15, 60, 300, 900] as const;

function parseTimeout(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

export function getAutoLockTimeoutSeconds(settings: Record<string, unknown>): number {
  const seconds = parseTimeout(settings["app.security.auto_lock_seconds"]);
  if (seconds !== null) return seconds;

  const legacyMinutes = parseTimeout(settings["app.security.auto_lock_minutes"]);
  return legacyMinutes === null ? 0 : legacyMinutes * 60;
}
