import { getDictionary, getPreferences } from "@/lib/i18n/server";
import { AuthPanel } from "@/components/public/AuthPanel";
import { SiteFooter } from "@/components/public/SiteFooter";
import { PublicPreferences } from "@/components/public/PublicPreferences";
import { Icon } from "@/components/ui/Icon";
import { InstallPrompt } from "@/components/ui/InstallPrompt";
import type { Metadata } from "next";
import { HOME_DESCRIPTION, HOME_TITLE, SITE_NAME, SITE_URL } from "@/lib/site";

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
};

/** What Résido is, for search engines (schema.org): the site, and the application it offers. */
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, url: `${SITE_URL}/`, name: SITE_NAME, inLanguage: "fr" },
    {
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      url: `${SITE_URL}/`,
      description: HOME_DESCRIPTION,
      applicationCategory: "BusinessApplication",
      applicationSubCategory: "Logiciel de gestion de copropriété",
      operatingSystem: "Web, iOS, Android",
      inLanguage: ["fr", "en"],
      image: `${SITE_URL}/icons/icon-512.png`,
    },
  ],
};

/**
 * Home for signed-out visitors, on one screen. Left: what Résido is, in a
 * few words, over the brand's arches. Right: theme and language, then sign in
 * or create an account. The footer runs under both. Phones show the sign-in
 * side only.
 */
export default async function PublicHomePage() {
  const { t } = await getDictionary();
  const { theme } = await getPreferences();

  return (
    <div className="landing">
      <script
        type="application/ld+json"
        // Our own constant, escaped anyway as the Next.js guide advises.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }}
      />
      <div className="landing-main">
        <section className="landing-hero">

          <div className="relative flex items-center gap-3">
            <span className="brand-mark bg-on-night text-night">R</span>
            <span className="text-xl font-semibold tracking-tight">Résido</span>
          </div>

          <div className="relative flex max-w-[600px] flex-col gap-6">
            <span className="text-[13px] font-medium text-[#8db4e6]">
              {t.landingEyebrow}
            </span>
            <h1 className="display text-[clamp(34px,3.2vw,44px)]">{t.tagline}</h1>
            <p className="max-w-[470px] text-[15.5px] leading-relaxed text-night-soft">{t.taglineText}</p>
            <ul className="flex flex-col gap-3">
              {[t.perk1, t.perk2, t.perk3].map((perk) => (
                <li key={perk} className="flex items-center gap-3 text-[14px] text-night-ink">
                  <span className="flex h-[30px] w-[30px] items-center justify-center rounded-lg border border-white/10 bg-white/5 text-[#8db4e6]">
                    <Icon name="check" size={14} strokeWidth={2.6} />
                  </span>
                  {perk}
                </li>
              ))}
            </ul>
          </div>

          {/* Keeps the headline block centred between the brand and the footer. */}
          <span aria-hidden="true" />
        </section>

        <aside className="landing-auth">
          <div className="landing-auth-inner">
            {/* Theme and language on top; the brand joins them on phones, where the left panel is hidden. */}
            <div className="landing-auth-top">
              <span className="flex items-center gap-3 lg:invisible">
                <span className="brand-mark">R</span>
                <span className="text-xl font-semibold tracking-tight">Résido</span>
              </span>
              <PublicPreferences theme={theme} />
            </div>
            <div className="flex flex-1 items-center">
              <AuthPanel />
            </div>
            <InstallPrompt className="mx-auto w-full max-w-[440px]" />
            {/* Phones hide the presentation panel: what Résido is, said here in short. */}
            <section className="landing-intro lg:hidden" aria-label={t.landingEyebrow}>
              <span className="eyebrow">{t.landingEyebrow}</span>
              <p className="landing-intro-title">{t.tagline}</p>
              <p className="text-[15px] leading-relaxed text-muted">{t.taglineText}</p>
              <ul className="flex flex-col gap-2">
                {[t.perk1, t.perk2, t.perk3].map((perk) => (
                  <li key={perk} className="flex items-center gap-2.5 text-sm font-semibold">
                    <span className="text-olive">
                      <Icon name="check" size={15} strokeWidth={2.6} />
                    </span>
                    {perk}
                  </li>
                ))}
              </ul>
            </section>
            <p className="hidden items-center justify-center gap-2 text-center text-[13px] text-muted sm:flex">
              <Icon name="lock" size={15} />
              {t.authNote}
            </p>
          </div>
        </aside>
      </div>
      <SiteFooter t={t} night />
    </div>
  );
}
