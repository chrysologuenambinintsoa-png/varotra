export function isPlatformNetworkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(failed to fetch|fetch failed|networkerror|load failed)/i.test(message);
}

export function platformErrorMessage(error: unknown, connectionError: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (isPlatformNetworkError(error)) {
    return connectionError;
  }
  return message;
}
