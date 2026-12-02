// The error type every API call throws, plus the account check for deferred writes. Kept free of
// React Native imports so it can be unit-tested; lib/api/client.ts re-exports it.
import { UserFacingError } from "../net-errors";

export type ApiErrorKind = "offline" | "timeout" | "auth" | "client" | "server" | "unknown";

export class ApiError extends UserFacingError {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  /** Machine-readable reason from the server's `{ code }`, when it sends one. */
  readonly code: string | null;
  constructor(kind: ApiErrorKind, message: string, status: number | null = null, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

/** A write queued by one account must never be sent with another account's session. */
export function assertSessionOwner(expectedUserId: string | undefined, sessionUserId: string): void {
  if (expectedUserId && expectedUserId !== sessionUserId) {
    throw new ApiError("auth", "Please log in to the account that saved this workout.");
  }
}
