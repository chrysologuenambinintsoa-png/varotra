import { describe, expect, it } from "vitest";
import { getAutoLockTimeoutSeconds } from "@/services/auto-lock";

describe("auto-lock timeout", () => {
  it("uses the new seconds setting, including an explicit always-on value", () => {
    expect(getAutoLockTimeoutSeconds({ "app.security.auto_lock_seconds": 15 })).toBe(15);
    expect(getAutoLockTimeoutSeconds({
      "app.security.auto_lock_seconds": 0,
      "app.security.auto_lock_minutes": 5,
    })).toBe(0);
  });

  it("preserves existing minute-based settings", () => {
    expect(getAutoLockTimeoutSeconds({ "app.security.auto_lock_minutes": 5 })).toBe(300);
  });

  it("defaults to always on when no timeout is configured", () => {
    expect(getAutoLockTimeoutSeconds({})).toBe(0);
  });
});
