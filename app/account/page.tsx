import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { getDictionary, getPreferences } from "@/lib/i18n/server";
import { listResidenceCards } from "@/lib/domain/residences/service";
import { AppHeader } from "@/components/shell/AppHeader";
import { AccountSettings } from "@/components/shell/AccountSettings";
import { PageHeader } from "@/components/ui/Display";
import { Icon } from "@/components/ui/Icon";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getDictionary();
  // Private, like everything behind sign-in.
  return { title: t.accountSettings, robots: { index: false, follow: false } };
}

/** The account's settings, as a page: appearance, profile, security, data. Reached from the account menu. */
export default async function AccountPage() {
  const user = await requireUser();
  const [{ t }, { theme }, cards] = await Promise.all([getDictionary(), getPreferences(), listResidenceCards(user.userId)]);
  const residences = cards.map((c) => ({ id: c.id, name: c.name }));
  return (
    <div className="flex min-h-full flex-col">
      <AppHeader user={user} />
      <main className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-6 px-4 pb-16 pt-8 sm:px-6 md:px-9 md:pt-10">
        <Link href="/residences" className="btn btn-link self-start">
          <Icon name="chevronLeft" size={14} />
          {t.yourResidences}
        </Link>
        <PageHeader title={t.accountSettings} subtitle={`${user.name} · ${user.email}`} />
        <AccountSettings user={{ name: user.name, email: user.email }} theme={theme} residences={residences} />
      </main>
    </div>
  );
}
