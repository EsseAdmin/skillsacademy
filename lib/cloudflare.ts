import { getCloudflareContext } from "@opennextjs/cloudflare";

// The Cloudflare bindings this app uses (declared in wrangler.jsonc).
export interface AppCloudflareEnv {
  /** Hyperdrive config in front of the Postgres database. */
  HYPERDRIVE?: { connectionString: string };
  /** R2 bucket holding uploaded files (replaces Netlify Blobs). */
  UPLOADS?: R2BucketLike;
  /** This Worker itself, so it can call its own routes without going back out through the internet. */
  WORKER_SELF_REFERENCE?: { fetch: typeof fetch };
}

// The slice of the R2 bucket API that lib/storage.ts uses.
export interface R2BucketLike {
  put(key: string, value: ArrayBuffer | Uint8Array): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string): Promise<void>;
}

/**
 * The Cloudflare bindings when the app is running on Cloudflare Workers, or null anywhere else
 * (Netlify, `next dev`, the test scripts). Everything Cloudflare-specific hangs off this, so the
 * same code keeps working on Netlify until the DNS switch.
 */
export function cloudflareEnv(): AppCloudflareEnv | null {
  try {
    return getCloudflareContext().env as AppCloudflareEnv;
  } catch {
    return null;
  }
}

/**
 * fetch() for one of this app's own routes. On Cloudflare it goes through the Worker's service
 * binding to itself, because a Worker serving a custom hostname can't reliably fetch that same
 * hostname over the internet. Elsewhere it's a plain fetch().
 */
export function selfFetch(url: URL | string, init?: RequestInit): Promise<Response> {
  const self = cloudflareEnv()?.WORKER_SELF_REFERENCE;
  return self ? self.fetch(url.toString(), init) : fetch(url, init);
}
