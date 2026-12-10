// Encrypts a small secret (an academy's avatar-provider API key) before it is stored, so a copy of the database alone
// does not reveal it. AES-256-GCM with a key derived from AUTH_SECRET: change AUTH_SECRET and stored keys can no longer
// be read (the admin simply enters them again). Values are "v1:<iv>:<tag>:<data>" in base64url.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { authSecret } from "@/lib/secret";

function key(): Buffer {
  return createHash("sha256").update(`secret-box|${authSecret()}`).digest();
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(":");
}

/** The secret, or null if it is missing, damaged or was sealed with a different AUTH_SECRET. */
export function openSecret(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  const [v, iv, tag, data] = sealed.split(":");
  if (v !== "v1" || !iv || !tag || !data) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
