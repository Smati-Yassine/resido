import type { Metadata, Viewport } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
import { getDictionary, getPreferences } from "@/lib/i18n/server";
import { I18nProvider } from "@/components/ui/I18nProvider";
import { ToastProvider } from "@/components/ui/Toaster";
import { AppRuntime } from "@/components/ui/AppRuntime";
import { HOME_DESCRIPTION, HOME_TITLE, SITE_NAME, SITE_URL } from "@/lib/site";
import "./globals.css";

const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"], axes: ["opsz"] });
// Geist for everything; Fraunces only for the "R" brand mark.
const geist = Geist({ variable: "--font-geist", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

/**
 * Defaults for every page: each sets its own title (shown as "<title> · Résido"),
 * the public ones their description and canonical address too.
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: HOME_TITLE, template: `%s · ${SITE_NAME}` },
  description: HOME_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "fr_FR",
    title: HOME_TITLE,
    description: HOME_DESCRIPTION,
    url: "/",
  },
  twitter: { card: "summary_large_image", title: HOME_TITLE, description: HOME_DESCRIPTION },
  verification: process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : undefined,
  // Added to an iPhone's home screen, it opens as an app of its own.
  appleWebApp: { capable: true, title: "Résido", statusBarStyle: "default" },
  // app/favicon.ico is linked by Next itself; a larger one for sharp screens and
  // Google's result icon (48 px or more), then the home screen's.
  icons: {
    icon: [{ url: "/icons/favicon-96.png", type: "image/png", sizes: "96x96" }],
    apple: "/icons/apple-touch-icon.png",
  },
  formatDetection: { telephone: false },
};

/**
 * The page fills the whole screen, under the notch and the home indicator
 * too (the layout keeps clear of them: --safe-* in globals.css), and the
 * browser's bars take the colour of the chosen theme's top bar.
 */
export async function generateViewport(): Promise<Viewport> {
  const { theme } = await getPreferences();
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    // --surface-2 of each theme (a meta tag cannot read the CSS tokens).
    themeColor: theme === "dark" ? "#111113" : "#ffffff",
    colorScheme: theme,
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { theme } = await getPreferences();
  const { t, locale } = await getDictionary();
  return (
    <html lang={locale} data-theme={theme} className={`${fraunces.variable} ${geist.variable} ${geistMono.variable}`}>
      <body>
        <I18nProvider t={t} locale={locale}>
          <ToastProvider>
            {children}
            <AppRuntime />
          </ToastProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
