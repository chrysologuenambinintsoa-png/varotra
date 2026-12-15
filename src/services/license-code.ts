const LICENSE_API_BASE_URL = import.meta.env.VITE_LICENSE_API_BASE_URL?.trim().replace(/\/+$/, "");

export type LicenseCodeErrorReason = "service_not_configured" | "invalid_code" | "service_unavailable";
export type LicenseCodeErrorTranslationKey =
  | "license.activationServiceNotConfigured"
  | "license.activationCodeInvalid"
  | "license.activationServiceUnavailable";

export const licenseCodeErrorTranslationKey: Record<LicenseCodeErrorReason, LicenseCodeErrorTranslationKey> = {
  service_not_configured: "license.activationServiceNotConfigured",
  invalid_code: "license.activationCodeInvalid",
  service_unavailable: "license.activationServiceUnavailable",
};

export class LicenseCodeError extends Error {
  constructor(readonly reason: LicenseCodeErrorReason) {
    super(reason);
    this.name = "LicenseCodeError";
  }
}

export function formatLicenseCode(value: string): string {
  const raw = value.replace(/[^a-z\d]/gi, "").toUpperCase().slice(0, 16);
  return raw.match(/.{1,4}/g)?.join("-") ?? "";
}

export function isCompleteLicenseCode(value: string): boolean {
  return /^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){3}$/.test(value);
}

export async function redeemLicenseCode(code: string): Promise<string> {
  if (!isCompleteLicenseCode(code)) throw new LicenseCodeError("invalid_code");
  if (!LICENSE_API_BASE_URL) throw new LicenseCodeError("service_not_configured");

  let response: Response;
  try {
    response = await fetch(`${LICENSE_API_BASE_URL}/v1/licenses/redeem`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ activation_code: code }),
    });
  } catch {
    throw new LicenseCodeError("service_unavailable");
  }

  if (response.status === 400 || response.status === 404) {
    throw new LicenseCodeError("invalid_code");
  }
  if (!response.ok) throw new LicenseCodeError("service_unavailable");

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new LicenseCodeError("service_unavailable");
  }
  if (!result || typeof result !== "object" || !("token" in result) || typeof result.token !== "string") {
    throw new LicenseCodeError("service_unavailable");
  }
  return result.token;
}
