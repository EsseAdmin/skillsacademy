// A small server-side client for Anam's REST API (https://docs.anam.ai): rendering a lesson video from a script, and minting the
// short-lived token a learner's browser uses to start a live conversation. The API key never leaves the server and is never logged.
//
// Needs ANAM_API_KEY (created in Anam Lab → Settings → API keys, set in Netlify's environment). ANAM_API_BASE overrides the host.

export class AnamError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null = null) {
    super(message);
  }
  /** The provider has no free slot (or is rate limiting): try again later rather than failing the job. */
  get busy() {
    return this.status === 429 || this.status === 409 || /concurren|rate|capacity|limit/i.test(this.code ?? "");
  }
  /** Worth retrying: a network problem or a provider error, not a rejected request. */
  get transient() {
    return this.status === 0 || this.status >= 500 || this.busy;
  }
}

export const anamBase = () => (process.env.ANAM_API_BASE || "https://api.anam.ai").replace(/\/+$/, "");
export const anamConfigured = () => !!(process.env.ANAM_API_KEY || "").trim();

async function call<T>(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<T> {
  const key = (process.env.ANAM_API_KEY || "").trim();
  if (!key) throw new AnamError("The avatar service isn't connected: ANAM_API_KEY isn't set.", 0, "not_configured");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  try {
    const res = await fetch(`${anamBase()}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json", ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(opts.headers ?? {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: ctrl.signal,
      cache: "no-store",
    });
    const text = await res.text();
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const o = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
      const err = (o.error && typeof o.error === "object" ? o.error : o) as Record<string, unknown>;
      const msg = String(err.message ?? err.error ?? o.message ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 240);
      throw new AnamError(msg || `The avatar service answered ${res.status}.`, res.status, typeof err.code === "string" ? err.code : null);
    }
    return json as T;
  } catch (e) {
    if (e instanceof AnamError) throw e;
    throw new AnamError(e instanceof Error && e.name === "AbortError" ? "The avatar service took too long to answer." : "Couldn't reach the avatar service.", 0, "network");
  } finally {
    clearTimeout(timer);
  }
}

export type AnamVideoStatus = "pending" | "running" | "finalizing" | "completed" | "failed" | "cancelled";
export interface AnamVideo {
  id: string;
  status: AnamVideoStatus;
  content?: { available?: boolean; url?: string | null; expiresAt?: string | null } | null;
  durationSeconds?: number | null;
  failure?: { code?: string; message?: string; retryable?: boolean } | null;
  truncated?: boolean | null;
}

export const Anam = {
  /** Starts rendering a video. The idempotency key makes a repeated request (a retry after a timeout) return the same video. */
  createVideo(p: { script: string; avatarId: string; voiceId: string; languageCode?: string; idempotencyKey: string; metadata?: Record<string, string> }): Promise<AnamVideo> {
    return call<AnamVideo>("POST", "/v1/avatar-videos", {
      headers: { "Idempotency-Key": p.idempotencyKey },
      body: { script: p.script, avatarId: p.avatarId, voiceId: p.voiceId, ...(p.languageCode ? { languageCode: p.languageCode } : {}), ...(p.metadata ? { metadata: p.metadata } : {}) },
    });
  },
  /** The video's state; when it is finished this carries a fresh presigned URL (valid about an hour). */
  getVideo(id: string): Promise<AnamVideo> {
    return call<AnamVideo>("GET", `/v1/avatar-videos/${encodeURIComponent(id)}`);
  },
  async cancelVideo(id: string): Promise<void> {
    await call("POST", `/v1/avatar-videos/${encodeURIComponent(id)}/cancel`, { body: {} }).catch(() => {});
  },
  /**
   * A token a browser uses to start one live conversation. The persona is described inline (no stored persona): the avatar and voice
   * come from the library, and the brain is ours (CUSTOMER_CLIENT_V1) so the answers come from the course notes, not from the provider's model.
   */
  async createSessionToken(p: { avatarId: string; voiceId: string; systemPrompt: string; languageCode: string; maxSessionLengthSeconds: number; initialMessage?: string }): Promise<string> {
    const r = await call<{ sessionToken?: string }>("POST", "/v1/auth/session-token", {
      body: {
        personaConfig: {
          avatarId: p.avatarId,
          voiceId: p.voiceId,
          llmId: "CUSTOMER_CLIENT_V1",
          systemPrompt: p.systemPrompt,
          languageCode: p.languageCode,
          maxSessionLengthSeconds: p.maxSessionLengthSeconds,
          ...(p.initialMessage ? { initialMessage: p.initialMessage } : { skipGreeting: true }),
        },
        sessionOptions: { showAIAvatarDisclosure: true },
        maxSessions: 1,
        expiresInSeconds: 120,
      },
    });
    if (!r?.sessionToken) throw new AnamError("The avatar service didn't return a session token.", 502);
    return r.sessionToken;
  },
  /** Lists avatars: used by the Super Admin "test connection" and when adding an avatar by its id. */
  listAvatars(perPage = 5): Promise<{ data?: { id: string; displayName?: string }[] }> {
    return call("GET", `/v1/avatars?perPage=${perPage}`);
  },
  getAvatar(id: string): Promise<{ id: string; displayName?: string; variantName?: string; description?: string; portraitImageUrl?: string; imageUrl?: string }> {
    return call("GET", `/v1/avatars/${encodeURIComponent(id)}`);
  },
};
