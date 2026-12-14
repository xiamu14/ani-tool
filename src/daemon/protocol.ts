import type { StructuredErrorPayload } from "../shared/errors.ts";

export interface DaemonRequest {
  readonly id: string;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

export interface DaemonResponse {
  readonly id: string;
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: StructuredErrorPayload;
}
