import Link from "next/link";
import type { SignedInUser } from "@/lib/session";
import { UserMenu } from "./UserMenu";

/** Top bar of the signed-in pages outside a residence (residence list, signed-in 404). */
export function AppHeader({ user }: { user: SignedInUser }) {
  return (
    <header className="topbar">
      <Link href="/residences" className="flex items-center gap-3 text-ink no-underline hover:text-ink">
        <span className="brand-mark">R</span>
        <span className="text-[17px] font-semibold tracking-tight">Résido</span>
      </Link>
      <UserMenu user={{ name: user.name, email: user.email }} />
    </header>
  );
}
