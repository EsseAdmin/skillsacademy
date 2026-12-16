// Rules for the Super Admin's own password (changing it needs the current password AND an emailed code, see
// lib/actions/superAdminPassword.ts). Pure functions, shared by the form, the server action and the tests.

export const MIN_SA_PASSWORD = 12;

/** Returns an error message, or null when the new password is acceptable. */
export function checkNewSuperAdminPassword(next: string, confirm: string, current: string, email: string): string | null {
  if (next.length < MIN_SA_PASSWORD) return `The new password must be at least ${MIN_SA_PASSWORD} characters.`;
  if (next.length > 200) return "The new password is too long.";
  if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) return "The new password must contain at least one letter and one number.";
  if (next !== confirm) return "The new password and its confirmation don't match.";
  if (next === current) return "The new password must be different from the current one.";
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (next.toLowerCase() === email.toLowerCase() || (local.length >= 4 && next.toLowerCase().includes(local))) return "The new password must not contain your email address.";
  return null;
}
