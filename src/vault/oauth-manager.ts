export interface OAuthTokenBundle {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresAtMs?: number;
  readonly tokenType?: string;
}

export type TokenRefreshFn = (current: OAuthTokenBundle) => Promise<OAuthTokenBundle>;

const REFRESH_BUFFER_MS = 60_000;

export class OAuthTokenManager {
  private readonly inflight = new Map<string, Promise<OAuthTokenBundle>>();

  isExpired(bundle: OAuthTokenBundle, nowMs: number = Date.now()): boolean {
    if (!bundle.expiresAtMs) {
      return false;
    }
    return bundle.expiresAtMs - REFRESH_BUFFER_MS <= nowMs;
  }

  async ensureValidToken(
    key: string,
    current: OAuthTokenBundle,
    refreshFn: TokenRefreshFn,
    persistFn: (updated: OAuthTokenBundle) => Promise<void>,
    nowMs: number = Date.now()
  ): Promise<OAuthTokenBundle> {
    if (!this.isExpired(current, nowMs)) {
      return current;
    }

    const existing = this.inflight.get(key);
    if (existing) {
      return existing;
    }

    const task = (async () => {
      const updated = await refreshFn(current);
      await persistFn(updated);
      return updated;
    })();

    this.inflight.set(key, task);
    try {
      return await task;
    } finally {
      this.inflight.delete(key);
    }
  }
}
