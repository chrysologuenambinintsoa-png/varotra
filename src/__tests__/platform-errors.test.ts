import { describe, expect, it } from "vitest";

import { isPlatformNetworkError, platformErrorMessage } from "../modules/platform/errors";

describe("platformErrorMessage", () => {
  it("replaces browser fetch failures with the translated connection message", () => {
    expect(platformErrorMessage(new TypeError("Failed to fetch"), "Connection unavailable"))
      .toBe("Connection unavailable");
  });

  it("preserves actionable server errors", () => {
    expect(platformErrorMessage(new Error("Invalid verification code"), "Connection unavailable"))
      .toBe("Invalid verification code");
  });

  it("recognizes connection failures separately from server validation errors", () => {
    expect(isPlatformNetworkError(new TypeError("NetworkError when attempting to fetch"))).toBe(true);
    expect(isPlatformNetworkError(new Error("Invalid verification code"))).toBe(false);
  });
});
