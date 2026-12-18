export type ToolErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "PERMISSION_DENIED"
  | "AUTH_MISSING"
  | "AUTH_FAILED"
  | "CONFIG_INVALID"
  | "NETWORK_ERROR"
  | "PROTOCOL_ERROR"
  | "DAEMON_UNAVAILABLE"
  | "ACTION_REQUIRED"
  | "INTERNAL_ERROR";

export interface StructuredErrorPayload {
  readonly code: ToolErrorCode;
  readonly message: string;
  readonly hint?: string;
  readonly actionRequired?: string;
  readonly details?: Record<string, unknown>;
}

export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly hint?: string;
  readonly actionRequired?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ToolErrorCode,
    message: string,
    options?: {
      hint?: string;
      actionRequired?: string;
      details?: Record<string, unknown>;
      cause?: unknown;
    }
  ) {
    super(message, { cause: options?.cause });
    this.name = "ToolError";
    this.code = code;
    this.hint = options?.hint;
    this.actionRequired = options?.actionRequired;
    this.details = options?.details;
  }

  toPayload(): StructuredErrorPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.actionRequired ? { actionRequired: this.actionRequired } : {}),
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function normalizeError(err: unknown): StructuredErrorPayload {
  if (err instanceof ToolError) {
    return err.toPayload();
  }
  if (err instanceof Error) {
    return {
      code: "INTERNAL_ERROR",
      message: err.message,
    };
  }
  return {
    code: "INTERNAL_ERROR",
    message: String(err),
  };
}
