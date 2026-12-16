import Link from "next/link";
import { hasAccountCookie } from "@/lib/accountAuth";

/** For an academy admin who also signed in to their account: a way back to all their academies. */
export default async function AccountLink() {
  if (!(await hasAccountCookie())) return null;
  return (
    <div className="px-6 pb-4 flex flex-col gap-2">
      <Link href="/account" prefetch={false} className="text-xs font-semibold underline opacity-80 hover:opacity-100" data-testid="back-to-account">
        ← All your academies
      </Link>
      <Link href="/account/new" prefetch={false} className="text-xs font-semibold underline opacity-80 hover:opacity-100" data-testid="add-another-academy">
        + Add another academy
      </Link>
    </div>
  );
}
