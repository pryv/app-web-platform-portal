import { useTranslation } from "react-i18next";
import { Button, TableScroll, TextInput } from "../../contract";
import { DEFAULT_HOSTING, type HostingItem, type RegionItem, type ZoneItem } from "./hostings";
import { hostingsDraft } from "./keys";

/** A core as the editor shows it beside the hostings: its id and the hosting its files name (`core.hosting`; none is `default`). */
export interface HostingCore {
  id: string;
  hosting: string | null;
}

const newHosting = (): HostingItem => ({ key: "", name: "", url: "", description: "", rest: {} });
const newZone = (): ZoneItem => ({ key: "", name: "", rest: {}, hostings: [newHosting()] });
const newRegion = (): RegionItem => ({ key: "", name: "", rest: {}, zones: [newZone()] });

/**
 * The hostings hierarchy edited as a tree: regions, their zones, the zones'
 * hostings (key, name, address, description), each added or removed in
 * place. Beside each hosting, the cores whose files name it; the cores whose
 * hosting the edited hierarchy does not list are named (the core refuses such
 * a hierarchy, 409 `platform-config-in-use`, which stays the authority: it
 * also counts the administrator grants and the cores this portal does not list).
 */
export default function HostingsField(props: { label: string; hint: string; error: string | null; draft: string; cores: readonly HostingCore[]; onChange: (draft: string) => void }) {
  const { t } = useTranslation("config");
  const model = hostingsDraft(props.draft) ?? [];
  const write = (next: RegionItem[]) => props.onChange(JSON.stringify(next));
  const hostingOf = (c: HostingCore) => c.hosting ?? DEFAULT_HOSTING;
  const listed = new Set(model.flatMap((r) => r.zones.flatMap((z) => z.hostings.map((h) => h.key.trim()))));
  const unplaced = props.cores.filter((c) => !listed.has(hostingOf(c)));

  const setRegion = (i: number, patch: Partial<RegionItem>) => write(model.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const setZone = (i: number, j: number, patch: Partial<ZoneItem>) => setRegion(i, { zones: model[i].zones.map((z, k) => (k === j ? { ...z, ...patch } : z)) });
  const setHosting = (i: number, j: number, k: number, patch: Partial<HostingItem>) =>
    setZone(i, j, { hostings: model[i].zones[j].hostings.map((h, n) => (n === k ? { ...h, ...patch } : h)) });
  const named = (key: string, fallback: string) => (key.trim() === "" ? fallback : key.trim());

  return (
    <fieldset className="mb-3" data-testid="hostings-editor">
      <legend className="font-medium">{props.label}</legend>
      {model.map((r, i) => {
        const rName = named(r.key, t("hostings.regionN", { n: i + 1 }));
        return (
          <section key={i} aria-label={t("hostings.regionLabel", { region: rName })} className="mb-3 rounded border border-divider p-2" data-testid="hostings-region">
            <div className="mb-2 flex flex-wrap items-end gap-2">
              <label className="text-sm">
                {t("hostings.regionKey")}
                <TextInput aria-label={t("hostings.regionKeyOf", { n: i + 1 })} value={r.key} onChange={(ev) => setRegion(i, { key: ev.target.value })} />
              </label>
              <label className="text-sm">
                {t("hostings.name")}
                <TextInput aria-label={t("hostings.regionNameOf", { region: rName })} value={r.name} onChange={(ev) => setRegion(i, { name: ev.target.value })} />
              </label>
              <Button variant="secondary" aria-label={t("hostings.removeRegion", { region: rName })} onClick={() => write(model.filter((_, k) => k !== i))}>
                {t("hostings.remove")}
              </Button>
            </div>
            {r.zones.map((z, j) => {
              const zName = named(z.key, t("hostings.zoneN", { n: j + 1 }));
              return (
                <div key={j} className="mb-2 ml-4 border-l border-divider pl-3" data-testid="hostings-zone">
                  <div className="mb-1 flex flex-wrap items-end gap-2">
                    <label className="text-sm">
                      {t("hostings.zoneKey")}
                      <TextInput aria-label={t("hostings.zoneKeyOf", { region: rName, n: j + 1 })} value={z.key} onChange={(ev) => setZone(i, j, { key: ev.target.value })} />
                    </label>
                    <label className="text-sm">
                      {t("hostings.name")}
                      <TextInput aria-label={t("hostings.zoneNameOf", { zone: zName })} value={z.name} onChange={(ev) => setZone(i, j, { name: ev.target.value })} />
                    </label>
                    <Button variant="secondary" aria-label={t("hostings.removeZone", { zone: zName })} onClick={() => setRegion(i, { zones: r.zones.filter((_, k) => k !== j) })}>
                      {t("hostings.remove")}
                    </Button>
                  </div>
                  <TableScroll>
                    <table className="mb-1 ml-4 text-sm">
                      <thead>
                        <tr>
                          <th className="pr-2 text-left">{t("hostings.hostingKey")}</th>
                          <th className="pr-2 text-left">{t("hostings.name")}</th>
                          <th className="pr-2 text-left">{t("hostings.url")}</th>
                          <th className="pr-2 text-left">{t("hostings.description")}</th>
                          <th className="pr-2 text-left">{t("hostings.cores")}</th>
                          <th>
                            <span className="sr-only">{t("col.actions")}</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {z.hostings.map((h, k) => {
                          const hName = named(h.key, t("hostings.hostingN", { n: k + 1 }));
                          const cores = props.cores.filter((c) => hostingOf(c) === h.key.trim()).map((c) => c.id);
                          return (
                            <tr key={k} data-testid="hostings-hosting">
                              <td className="pr-2">
                                <TextInput aria-label={t("hostings.hostingKeyOf", { zone: zName, n: k + 1 })} value={h.key} onChange={(ev) => setHosting(i, j, k, { key: ev.target.value })} />
                              </td>
                              <td className="pr-2">
                                <TextInput aria-label={t("hostings.hostingNameOf", { hosting: hName })} value={h.name} onChange={(ev) => setHosting(i, j, k, { name: ev.target.value })} />
                              </td>
                              <td className="pr-2">
                                <TextInput inputMode="url" aria-label={t("hostings.hostingUrlOf", { hosting: hName })} value={h.url} onChange={(ev) => setHosting(i, j, k, { url: ev.target.value })} />
                              </td>
                              <td className="pr-2">
                                <TextInput
                                  aria-label={t("hostings.hostingDescriptionOf", { hosting: hName })}
                                  value={h.description}
                                  onChange={(ev) => setHosting(i, j, k, { description: ev.target.value })}
                                />
                              </td>
                              <td className="pr-2 whitespace-nowrap">{cores.length === 0 ? <span className="text-muted">{t("hostings.noCore")}</span> : cores.join(", ")}</td>
                              <td>
                                <Button
                                  variant="secondary"
                                  aria-label={t("hostings.removeHosting", { hosting: hName })}
                                  onClick={() => setZone(i, j, { hostings: z.hostings.filter((_, n) => n !== k) })}
                                >
                                  {t("hostings.remove")}
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableScroll>
                  <Button variant="secondary" className="ml-4" aria-label={t("hostings.addHostingTo", { zone: zName })} onClick={() => setZone(i, j, { hostings: [...z.hostings, newHosting()] })}>
                    {t("hostings.addHosting")}
                  </Button>
                </div>
              );
            })}
            <Button variant="secondary" aria-label={t("hostings.addZoneTo", { region: rName })} onClick={() => setRegion(i, { zones: [...r.zones, newZone()] })}>
              {t("hostings.addZone")}
            </Button>
          </section>
        );
      })}
      <Button variant="secondary" onClick={() => write([...model, newRegion()])}>
        {t("hostings.addRegion")}
      </Button>
      {unplaced.length > 0 && (
        <p className="mt-2 text-sm text-danger" data-testid="hostings-unplaced">
          {t("hostings.unplaced", { cores: unplaced.map((c) => `${c.id} (${hostingOf(c)})`).join(", ") })}
        </p>
      )}
      <span className="mt-1 block text-sm text-muted">{props.hint}</span>
      {props.error != null && (
        <span role="alert" className="mt-1 block text-sm text-danger">
          {props.error}
        </span>
      )}
    </fieldset>
  );
}
