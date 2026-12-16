// The telephone number and postal address asked for at step 4 of creating an academy ("Your Account").
// Pure functions (no database, no framework) so the wizard, the server action and the tests all share the same rules.

export interface ContactDetails {
  phone: string;
  line1: string;
  line2: string;
  town: string;
  postcode: string;
  country: string;
}

export type ContactResult = { ok: true; value: ContactDetails } | { ok: false; error: string };

const oneLine = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** The company name: optional (an empty value means "none"), one line, up to 120 characters. */
export function parseCompanyName(raw: unknown): string {
  return oneLine(raw, 120);
}

/** A telephone number people can actually ring: digits plus + ( ) - . and spaces, 7 to 15 digits. */
export function parsePhone(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const text = oneLine(raw, 40);
  if (!text) return { ok: false, error: "Please enter a telephone number." };
  if (!/^\+?[0-9 ()\-.]+$/.test(text)) return { ok: false, error: "The telephone number can only contain digits, spaces and + ( ) - ." };
  const digits = text.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return { ok: false, error: "That telephone number doesn't look right. Please include the area or country code." };
  return { ok: true, value: text };
}

/** Reads and checks the contact fields. `get` returns the raw value for a field name (e.g. from FormData). */
export function parseContactDetails(get: (name: string) => unknown): ContactResult {
  const phone = parsePhone(get("phone"));
  if (!phone.ok) return phone;
  const line1 = oneLine(get("addressLine1"), 120);
  const line2 = oneLine(get("addressLine2"), 120);
  const town = oneLine(get("addressTown"), 80);
  const postcode = oneLine(get("addressPostcode"), 12).toUpperCase();
  const country = oneLine(get("addressCountry"), 60);
  if (!line1) return { ok: false, error: "Please enter the first line of your address." };
  if (!town) return { ok: false, error: "Please enter your town or city." };
  if (!postcode) return { ok: false, error: "Please enter your postcode." };
  if (!/^[A-Z0-9][A-Z0-9 \-]{1,10}[A-Z0-9]$/.test(postcode)) return { ok: false, error: "That postcode doesn't look right." };
  if (!country) return { ok: false, error: "Please enter your country." };
  return { ok: true, value: { phone: phone.value, line1, line2, town, postcode, country } };
}

/** One printable line: "1 High Street, Floor 2, London, SW1A 1AA, United Kingdom". Empty parts are skipped. */
export function formatAddress(a: { address_line1?: string | null; address_line2?: string | null; address_town?: string | null; address_postcode?: string | null; address_country?: string | null }): string {
  return [a.address_line1, a.address_line2, a.address_town, a.address_postcode, a.address_country].map((p) => (p ?? "").trim()).filter(Boolean).join(", ");
}
