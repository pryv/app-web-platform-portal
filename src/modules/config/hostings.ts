/**
 * The hostings hierarchy (`hostings`: regions > zones > hostings), as the
 * form edits it: lists in their order, so a key being typed (empty, or the
 * same as another for a moment) is still a row of its own. The core's schema
 * is closed and bounded; the checks here are the same, and the core checks
 * them again (and refuses a hierarchy that would leave out a core's hosting or
 * an administrator grant's scope: 409 `platform-config-in-use`).
 */

/** A hosting; `rest`: the fields the form does not edit (translations, the ignored `available` / `availableCore`), kept as they are. */
export interface HostingItem {
  key: string;
  name: string;
  url: string;
  description: string;
  rest: Record<string, unknown>;
}

export interface ZoneItem {
  key: string;
  name: string;
  rest: Record<string, unknown>;
  hostings: HostingItem[];
}

export interface RegionItem {
  key: string;
  name: string;
  rest: Record<string, unknown>;
  zones: ZoneItem[];
}

/** The hosting a core without `core.hosting` is placed under. */
export const DEFAULT_HOSTING = "default";

/** As the core: a region, zone or hosting key (the stricter of a grant scope id and an OAuth region key). */
const KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Regions, and zones or hostings under one node, at most. */
export const MAX_CHILDREN = 32;
const HTTP_URL = /^https?:\/\/[^\s"'<>\\@/]+(\/[^\s"'<>\\]*)?$/;
const hasControl = (s: string) => [...s].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v != null && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v : "");

function without(o: Obj, fields: readonly string[]): Obj {
  return Object.fromEntries(Object.entries(o).filter(([k]) => !fields.includes(k)));
}

/** The form's lists of a value (anything else than `{ regions: { ... } }` reads as none). */
export function toModel(value: unknown): RegionItem[] {
  if (!isObject(value) || !isObject(value.regions)) return [];
  return Object.entries(value.regions).map(([key, r]) => {
    const region = isObject(r) ? r : {};
    const zones = isObject(region.zones) ? region.zones : {};
    return {
      key,
      name: text(region.name),
      rest: without(region, ["name", "zones"]),
      zones: Object.entries(zones).map(([zkey, z]) => {
        const zone = isObject(z) ? z : {};
        const hostings = isObject(zone.hostings) ? zone.hostings : {};
        return {
          key: zkey,
          name: text(zone.name),
          rest: without(zone, ["name", "hostings"]),
          hostings: Object.entries(hostings).map(([hkey, h]) => {
            const hosting = isObject(h) ? h : {};
            return {
              key: hkey,
              name: text(hosting.name),
              url: text(hosting.url),
              description: text(hosting.description),
              rest: without(hosting, ["name", "url", "description"]),
            };
          }),
        };
      }),
    };
  });
}

/** A label of the form: none when empty. */
const label = (name: string, value: string) => (value.trim() === "" ? {} : { [name]: value.trim() });

/** The value of the form's lists (keys trimmed; an empty name, address or description is left out). */
export function fromModel(model: readonly RegionItem[]): { regions: Obj } {
  const regions: Obj = {};
  for (const r of model) {
    const zones: Obj = {};
    for (const z of r.zones) {
      const hostings: Obj = {};
      for (const h of z.hostings) {
        hostings[h.key.trim()] = { ...label("name", h.name), ...label("description", h.description), ...label("url", h.url), ...h.rest };
      }
      zones[z.key.trim()] = { ...label("name", z.name), ...z.rest, hostings };
    }
    regions[r.key.trim()] = { ...label("name", r.name), ...r.rest, zones };
  }
  return { regions };
}

/** Why the form's lists are refused (a message key of `config:invalid.*`, `line`: what it names), or null. */
export function modelProblem(model: readonly RegionItem[]): { error: string; line?: string; count?: number } | null {
  if (model.length === 0) return { error: "invalid.hostingsNoRegion" };
  if (model.length > MAX_CHILDREN) return { error: "invalid.hostingsTooMany", line: "regions" };
  const seen = { region: new Set<string>(), zone: new Set<string>(), hosting: new Set<string>() };
  const checkKey = (kind: "region" | "zone" | "hosting", raw: string) => {
    const key = raw.trim();
    if (!KEY_RE.test(key)) return { error: "invalid.hostingsKey", line: key === "" ? `(${kind})` : key };
    if (seen[kind].has(key)) return { error: `invalid.hostingsDuplicate-${kind}`, line: key };
    seen[kind].add(key);
    return null;
  };
  const checkLabel = (value: string, where: string) =>
    value.trim() !== "" && (value.trim().length > 200 || hasControl(value)) ? { error: "invalid.hostingsLabel", line: where } : null;
  for (const r of model) {
    const p = checkKey("region", r.key) ?? checkLabel(r.name, r.key);
    if (p != null) return p;
    if (r.zones.length > MAX_CHILDREN) return { error: "invalid.hostingsTooMany", line: r.key.trim() };
    for (const z of r.zones) {
      const pz = checkKey("zone", z.key) ?? checkLabel(z.name, z.key);
      if (pz != null) return pz;
      if (z.hostings.length > MAX_CHILDREN) return { error: "invalid.hostingsTooMany", line: z.key.trim() };
      for (const h of z.hostings) {
        const ph = checkKey("hosting", h.key) ?? checkLabel(h.name, h.key) ?? checkLabel(h.description, h.key);
        if (ph != null) return ph;
        const url = h.url.trim();
        if (url !== "" && (!HTTP_URL.test(url) || url.length > 2048)) return { error: "invalid.hostingsUrl", line: h.key.trim() };
      }
    }
  }
  return null;
}

/** The region and zone of a hosting in a value, or null. */
export function placeOf(value: unknown, hosting: string): { region: string; zone: string } | null {
  for (const r of toModel(value)) {
    for (const z of r.zones) if (z.hostings.some((h) => h.key === hosting)) return { region: r.key, zone: z.key };
  }
  return null;
}

/** Every hosting key of a value. */
export function hostingKeys(value: unknown): string[] {
  return toModel(value).flatMap((r) => r.zones.flatMap((z) => z.hostings.map((h) => h.key)));
}

/** A value in one line: `europe: eu-west (eu-1, eu-2); asia: ...`; null when it is not a hierarchy. */
export function hostingsText(value: unknown): string | null {
  if (!isObject(value) || !isObject(value.regions)) return null;
  return toModel(value)
    .map((r) => `${r.key}: ${r.zones.length === 0 ? "-" : r.zones.map((z) => `${z.key} (${z.hostings.length === 0 ? "-" : z.hostings.map((h) => h.key).join(", ")})`).join(", ")}`)
    .join("; ");
}
