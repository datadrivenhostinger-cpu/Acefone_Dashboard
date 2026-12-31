export type ErrorKind =
  | "authentication"
  | "api-disabled"
  | "permission"
  | "invalid-or-unsupported"
  | "not-found"
  | "quota"
  | "other";

/** Only a person can fix this, so nothing should retry it. */
export class ReauthorizationRequired extends Error {
  constructor(reason: string) {
    super(`${reason} Run "npm run auth" to sign in.`);
    this.name = "ReauthorizationRequired";
  }
}

type ErrorLike = {
  status?: number | string;
  code?: number | string;
  message?: string;
  response?: { status?: number; data?: unknown };
};

/**
 * Reduces a Google API error to a safe summary. The raw error must never be
 * logged: it carries the request config, including the Authorization header.
 */
export function describeError(error: unknown): { kind: ErrorKind; message: string } {
  const e = (error ?? {}) as ErrorLike;
  const status = Number(e.response?.status ?? e.status ?? e.code);
  const body = JSON.stringify(e.response?.data ?? "");
  const message = redact(e.message ?? "Unknown error");

  let kind: ErrorKind = "other";
  if (status === 401 || error instanceof ReauthorizationRequired || isInvalidGrant(error)) kind = "authentication";
  else if (/SERVICE_DISABLED|accessNotConfigured/.test(body)) kind = "api-disabled";
  else if (status === 429 || /quotaExceeded|rateLimitExceeded|RESOURCE_EXHAUSTED/i.test(body)) kind = "quota";
  else if (status === 403) kind = "permission";
  else if (status === 400) kind = "invalid-or-unsupported";
  else if (status === 404) kind = "not-found";
  return { kind, message };
}

export function isInvalidGrant(error: unknown): boolean {
  const e = (error ?? {}) as ErrorLike;
  const data = e.response?.data as { error?: unknown } | undefined;
  return data?.error === "invalid_grant" || /\binvalid_grant\b/.test(e.message ?? "");
}

export function redact(text: string): string {
  return text
    .replace(/ya29\.[\w.-]+/g, "[redacted]")
    .replace(/1\/\/[\w-]+/g, "[redacted]")
    .replace(/((?:refresh_token|client_secret|access_token)["']?\s*[=:]\s*["']?)[^\s"'&,}]+/gi, "$1[redacted]")
    .replace(/GOCSPX-[\w-]+/g, "[redacted]")
    .replace(/-----BEGIN[\s\S]*?-----END[^-]*-----/g, "[redacted]");
}
