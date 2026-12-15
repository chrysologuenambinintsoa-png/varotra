export function getLicenseExpirationBoundary(expiresAt: string | null): number | null {
  if (!expiresAt) return null;
  const date = expiresAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
  return timestamp + 86_400_000;
}
