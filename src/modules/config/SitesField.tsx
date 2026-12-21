import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select, TableScroll, TextArea, TextInput } from "../../contract";
import { ROW_SITE_HEADERS, type RouteItem, type SiteItem } from "./sites";

/** The form's lists of a draft (JSON of the items), empty when it is not one. */
function parsed<T>(draft: string): T[] {
  try {
    const v = JSON.parse(draft) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

const named = (name: string, fallback: string) => (name.trim() === "" ? fallback : name.trim());

type FieldProps = { label: string; hint: string; error: string | null; draft: string; files: readonly string[]; onChange: (draft: string) => void };

/**
 * Stable keys of the items of a list (removing a middle item does not move
 * the focus to the next one's fields), and the item whose name field takes
 * the focus once added. A list changed from outside gets fresh keys.
 */
function useItems(count: number) {
  const [list, setList] = useState(() => ({ keys: Array.from({ length: count }, (_, i) => i), next: count }));
  // The list's element (the name fields are found by their `data-name-field` mark), and the item to focus.
  const root = useRef<HTMLFieldSetElement>(null);
  const focusAt = useRef<number | null>(null);
  // A list changed from outside: keys by position, from the next free one.
  const keys = list.keys.length === count ? list.keys : Array.from({ length: count }, (_, i) => list.next + i);
  useEffect(() => {
    if (focusAt.current == null) return;
    root.current?.querySelectorAll<HTMLInputElement>("[data-name-field]")[focusAt.current]?.focus();
    focusAt.current = null;
  });
  return {
    keys,
    root,
    added: () => {
      focusAt.current = count;
      setList((s) => ({ keys: [...keys, s.next + count], next: s.next + count + 1 }));
    },
    removed: (i: number) => setList((s) => ({ keys: keys.filter((_, k) => k !== i), next: s.next + count })),
  };
}

/** The hint and the error of a field, with the ids its controls refer to (`aria-describedby`). */
function useDescription(error: string | null) {
  const id = useId();
  return { hintId: `${id}-hint`, errorId: `${id}-error`, describedBy: `${id}-hint${error != null ? ` ${id}-error` : ""}`, invalid: error != null };
}

function Footer(props: { hint: string; error: string | null; files: readonly string[]; filesText: string; hintId: string; errorId: string }) {
  return (
    <>
      {props.files.length > 0 && (
        <p className="mt-2 text-sm text-muted" data-testid="files-entries">
          {props.filesText}
        </p>
      )}
      <span id={props.hintId} className="mt-1 block text-sm text-muted">
        {props.hint}
      </span>
      {props.error != null && (
        <span id={props.errorId} role="alert" className="mt-1 block text-sm text-danger">
          {props.error}
        </span>
      )}
    </>
  );
}

/**
 * The proxied sites of the platform row (`hostedSites`), one group each: its
 * name, the https address it proxies to, and what a row may add (the
 * allowed headers, the frame ancestors, HSTS, the query forwarding). The
 * sites of this core's files are named, not edited (a row cannot name them).
 */
export function HostedSitesField(props: FieldProps) {
  const { t } = useTranslation("config");
  const model = parsed<SiteItem>(props.draft);
  const items = useItems(model.length);
  const d = useDescription(props.error);
  const aria = { "aria-describedby": d.describedBy, "aria-invalid": d.invalid };
  const write = (next: SiteItem[]) => props.onChange(JSON.stringify(next));
  const set = (i: number, patch: Partial<SiteItem>) => write(model.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const newSite: SiteItem = { name: "", proxy: "", headers: [], frameAncestors: [], hsts: "", forwardQuery: true };
  return (
    <fieldset ref={items.root} className="mb-3" data-testid="sites-editor">
      <legend className="font-medium">{props.label}</legend>
      {model.map((s, i) => {
        const name = named(s.name, t("sites.siteN", { n: i + 1 }));
        return (
          <fieldset key={items.keys[i]} className="mb-3 rounded border border-divider p-2" data-testid="site">
            <legend className="sr-only">{t("sites.siteLabel", { site: name })}</legend>
            <div className="mb-2 flex flex-wrap items-end gap-2">
              <label className="text-sm">
                {t("sites.name")}
                <TextInput data-name-field aria-label={t("sites.nameOf", { n: i + 1 })} {...aria} value={s.name} onChange={(ev) => set(i, { name: ev.target.value })} />
              </label>
              <label className="grow text-sm">
                {t("sites.proxy")}
                <TextInput inputMode="url" aria-label={t("sites.proxyOf", { site: name })} {...aria} value={s.proxy} onChange={(ev) => set(i, { proxy: ev.target.value })} />
              </label>
              <Button
                variant="secondary"
                aria-label={t("sites.remove", { site: name })}
                onClick={() => {
                  items.removed(i);
                  write(model.filter((_, k) => k !== i));
                }}
              >
                {t("sites.removeShort")}
              </Button>
            </div>
            <div className="mb-2 flex flex-wrap items-center gap-4">
              <label className="text-sm">
                {t("sites.hsts")}{" "}
                <Select aria-label={t("sites.hstsOf", { site: name })} {...aria} value={s.hsts} onChange={(ev) => set(i, { hsts: ev.target.value as SiteItem["hsts"] })}>
                  <option value="">{t("sites.hstsDefault")}</option>
                  <option value="auto">auto</option>
                  <option value="always">always</option>
                </Select>
              </label>
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" aria-label={t("sites.forwardQueryOf", { site: name })} {...aria} checked={s.forwardQuery} onChange={(ev) => set(i, { forwardQuery: ev.target.checked })} />
                {t("sites.forwardQuery")}
              </label>
            </div>
            <label className="mb-2 block text-sm">
              {t("sites.headers", { names: ROW_SITE_HEADERS.join(", ") })}
              <TextArea rows={2} aria-label={t("sites.headersOf", { site: name })} {...aria} value={s.headers.join("\n")} onChange={(ev) => set(i, { headers: ev.target.value.split("\n") })} />
            </label>
            <label className="block text-sm">
              {t("sites.frameAncestors")}
              <TextArea
                rows={2}
                aria-label={t("sites.frameAncestorsOf", { site: name })}
                {...aria}
                value={s.frameAncestors.join("\n")}
                onChange={(ev) => set(i, { frameAncestors: ev.target.value.split("\n") })}
              />
            </label>
          </fieldset>
        );
      })}
      <Button
        variant="secondary"
        onClick={() => {
          items.added();
          write([...model, newSite]);
        }}
      >
        {t("sites.add")}
      </Button>
      <Footer hint={props.hint} error={props.error} files={props.files} filesText={t("sites.files", { names: props.files.join(", ") })} hintId={d.hintId} errorId={d.errorId} />
    </fieldset>
  );
}

/**
 * The adapter routes of the platform row (`adapterRoutes`): each route's
 * name and the paths it claims. The upstream and the limits stay in each
 * core's files: a route a core's files give no upstream is not served there.
 */
export function AdapterRoutesField(props: FieldProps) {
  const { t } = useTranslation("config");
  const model = parsed<RouteItem>(props.draft);
  const items = useItems(model.length);
  const d = useDescription(props.error);
  const aria = { "aria-describedby": d.describedBy, "aria-invalid": d.invalid };
  const write = (next: RouteItem[]) => props.onChange(JSON.stringify(next));
  const set = (i: number, patch: Partial<RouteItem>) => write(model.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <fieldset ref={items.root} className="mb-3" data-testid="routes-editor">
      <legend className="font-medium">{props.label}</legend>
      <TableScroll>
        <table className="mb-2 w-full text-sm">
          <thead>
            <tr>
              <th className="text-left">{t("routes.name")}</th>
              <th className="text-left">{t("routes.paths")}</th>
              <th>
                <span className="sr-only">{t("col.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {model.map((r, i) => {
              const name = named(r.name, t("routes.routeN", { n: i + 1 }));
              return (
                <tr key={items.keys[i]} data-testid="route">
                  <td className="pr-2 align-top">
                    <TextInput data-name-field aria-label={t("routes.nameOf", { n: i + 1 })} {...aria} value={r.name} onChange={(ev) => set(i, { name: ev.target.value })} />
                  </td>
                  <td className="pr-2">
                    <TextArea rows={2} aria-label={t("routes.pathsOf", { route: name })} {...aria} value={r.paths.join("\n")} onChange={(ev) => set(i, { paths: ev.target.value.split("\n") })} />
                  </td>
                  <td className="align-top">
                    <Button
                      variant="secondary"
                      aria-label={t("routes.remove", { route: name })}
                      onClick={() => {
                        items.removed(i);
                        write(model.filter((_, k) => k !== i));
                      }}
                    >
                      {t("routes.removeShort")}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      <Button
        variant="secondary"
        onClick={() => {
          items.added();
          write([...model, { name: "", paths: [] }]);
        }}
      >
        {t("routes.add")}
      </Button>
      <Footer hint={props.hint} error={props.error} files={props.files} filesText={t("routes.files", { names: props.files.join(", ") })} hintId={d.hintId} errorId={d.errorId} />
    </fieldset>
  );
}
