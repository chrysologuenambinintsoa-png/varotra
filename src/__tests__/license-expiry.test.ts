import { describe, expect, it } from "vitest";
import { getLicenseExpirationBoundary } from "@/services/license-expiry";

describe("getLicenseExpirationBoundary", () => {
  it("expires just after the validity date in UTC", () => {
    expect(getLicenseExpirationBoundary("2026-12-31")).toBe(Date.parse("2027-01-01T00:00:00Z"));
    expect(getLicenseExpirationBoundary("2026-12-31T23:59:59Z")).toBe(Date.parse("2027-01-01T00:00:00Z"));
  });

  it("returns null when the license has no valid expiry date", () => {
    expect(getLicenseExpirationBoundary(null)).toBeNull();
    expect(getLicenseExpirationBoundary("not-a-date")).toBeNull();
    expect(getLicenseExpirationBoundary("2026-02-31")).toBeNull();
  });
});
