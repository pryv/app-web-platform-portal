import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { brand } from "./brand";
import type { PortalModule } from "./contract";

import en from "./locales/en.json";

/**
 * Languages this build ships. To add one: drop `src/locales/<code>.json`
 * next to `en.json`, import it below and list the code here; each module adds
 * its own `locales/<code>.json`. The parity test refuses a catalog that
 * misses or adds keys.
 */
export const SUPPORTED_LOCALES = ["en"] as const;

void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  supportedLngs: [...SUPPORTED_LOCALES],
  interpolation: {
    escapeValue: false, // React already escapes
    defaultVariables: { product: brand.productName },
  },
  resources: { en: { translation: en } },
});

/** Load each module's catalogs under its id (`t("<id>:key")`, or `useTranslation("<id>")`). */
export function registerModuleLocales(modules: readonly PortalModule[]): void {
  for (const m of modules) {
    for (const [lng, bundle] of Object.entries(m.locales ?? {})) {
      i18n.addResourceBundle(lng, m.id, bundle, true, true);
    }
  }
}

export default i18n;
