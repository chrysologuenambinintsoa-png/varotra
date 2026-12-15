import { describe, expect, it } from "vitest";
import { formatLicenseCode, isCompleteLicenseCode } from "@/services/license-code";

describe("license activation code formatting", () => {
  it("normalizes pasted values and groups exactly 16 characters", () => {
    expect(formatLicenseCode(" abcd 1234-efgh 5678-extra ")).toBe("ABCD-1234-EFGH-5678");
  });

  it("limits the input to 16 alphanumeric characters", () => {
    expect(formatLicenseCode("abcdefghijklmnopqrstuvwxyz")).toBe("ABCD-EFGH-IJKL-MNOP");
    expect(isCompleteLicenseCode("ABCD-EFGH-IJKL-MNOP")).toBe(true);
    expect(isCompleteLicenseCode("ABCD-EFGH-IJKL-MNO")).toBe(false);
  });
});
