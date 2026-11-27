import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "./i18n";
import { MODULES } from "./modules";

function keys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe("[I18N] catalogs", () => {
  it("[I18N1] every module with a catalog ships every supported language, with the same keys", () => {
    for (const m of MODULES) {
      if (m.locales == null) continue;
      const reference = keys(m.locales.en ?? {}).sort();
      for (const lng of SUPPORTED_LOCALES) {
        expect(m.locales[lng], `${m.id} ships ${lng}`).toBeDefined();
        expect(keys(m.locales[lng]).sort(), `${m.id} ${lng} keys`).toEqual(reference);
      }
    }
  });
});
