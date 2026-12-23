import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { useTranslation } from "react-i18next";
import { asTimeMs, formatTime } from "./time";
import type { CoreRef } from "./types";

/**
 * The portal's small UI kit, for modules: buttons, form fields, a table, a
 * built-in modal and confirmation dialog, a per-core section. Styled with the
 * theme tokens; nothing here sets an inline style (the core's CSP has no
 * `unsafe-inline`). Never use `window.confirm`, `alert` or `prompt`: use
 * `ConfirmDialog` or `useConfirm()`.
 */

/**
 * Button weights. `primary`: the act of the page or dialog. `secondary`: any
 * other act, Cancel. `danger-outline`: a destructive act that opens a
 * confirmation (it must not outweigh the safe path). `danger`: the solid red
 * act, kept for the confirming button inside such a confirmation.
 * `danger-link`: a forced or exceptional act placed under the normal one
 * ("Cannot wait? Force it now...").
 */
const BUTTON: Record<"primary" | "secondary" | "danger" | "danger-outline" | "danger-link", string> = {
  primary: "rounded px-3 py-1.5 bg-primary-fill text-white",
  secondary: "rounded px-3 py-1.5 border border-divider bg-card text-ink",
  danger: "rounded px-3 py-1.5 bg-danger-fill text-white",
  "danger-outline": "rounded px-3 py-1.5 border border-danger bg-card text-danger",
  "danger-link": "rounded px-1 py-0.5 text-sm text-danger underline",
};

export type ButtonVariant = keyof typeof BUTTON;

export function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const { variant = "primary", className = "", type = "button", ...rest } = props;
  return <button type={type} className={`disabled:opacity-60 ${BUTTON[variant]} ${className}`} {...rest} />;
}

const NOTICE: Record<"info" | "warning" | "danger" | "success", string> = {
  info: "border-divider border-l-4 border-l-primary bg-card",
  warning: "border-divider bg-warning",
  danger: "border-danger bg-card text-danger",
  success: "border-divider border-l-4 border-l-success bg-card",
};

/** A short message in the page flow. `danger` is announced (`role="alert"`), the others are a status. */
export function Notice(props: { tone?: keyof typeof NOTICE; children: ReactNode }) {
  const tone = props.tone ?? "info";
  return (
    <div role={tone === "danger" ? "alert" : "status"} data-tone={tone} className={`mb-3 rounded border px-3 py-2 ${NOTICE[tone]}`}>
      {tone === "success" ? (
        <div className="flex items-start gap-2">
          <span aria-hidden="true" className="font-medium text-success">
            ✓
          </span>
          <div className="min-w-0 flex-1">{props.children}</div>
        </div>
      ) : (
        props.children
      )}
    </div>
  );
}

/**
 * A state word as a small coloured badge (the word is always kept, the colour
 * only repeats it): `ok`, `info`, `warning`, `danger`, `neutral`.
 */
const BADGE: Record<"ok" | "info" | "warning" | "danger" | "neutral", string> = {
  ok: "border-success text-success",
  info: "border-primary text-primary",
  warning: "border-divider bg-warning text-ink",
  danger: "border-danger text-danger",
  neutral: "border-divider text-muted",
};

export function Badge(props: { tone?: keyof typeof BADGE; title?: string; children: ReactNode }) {
  return (
    <span title={props.title} data-tone={props.tone ?? "neutral"} className={`inline-block rounded border px-1.5 text-sm whitespace-nowrap ${BADGE[props.tone ?? "neutral"]}`}>
      {props.children}
    </span>
  );
}

/** A checkbox with its label: a 20 px box aligned on the first text line, the whole label clickable. */
export function Checkbox(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode; hint?: ReactNode }) {
  const { label, hint, className = "", ...rest } = props;
  return (
    <label className={`flex min-h-6 items-start gap-2 ${className}`}>
      <input type="checkbox" className="mt-0.5" {...rest} />
      <span className="min-w-0">
        {label}
        {hint != null && <span className="block text-sm text-muted">{hint}</span>}
      </span>
    </label>
  );
}

const FIELD = "mt-1 block w-full rounded border border-divider bg-body px-2 py-1 disabled:opacity-60";

/** Inputs whose value is short by nature get a width to match, not the whole line. */
const SHORT_INPUT = new Set(["number", "date", "time", "datetime-local"]);

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const { className = "", ...rest } = props;
  const short = props.type != null && SHORT_INPUT.has(props.type) ? "max-w-60" : "";
  return <input className={`${FIELD} ${short} ${className}`} {...rest} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  const { className = "", ...rest } = props;
  return <select className={`${FIELD} ${className}`} {...rest} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = "", ...rest } = props;
  return <textarea className={`${FIELD} ${className}`} {...rest} />;
}

/**
 * A labelled field: the label wraps the control, the hint and the error follow it.
 * Capped at a readable width; `wide` lets an editor (a template, a JSON value) take the line.
 */
export function FormField(props: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <label className={`mb-3 block ${props.wide === true ? "" : "max-w-2xl"}`}>
      <span className="font-medium">{props.label}</span>
      {props.children}
      {props.hint != null && <span className="mt-1 block text-sm text-muted">{props.hint}</span>}
      {props.error != null && (
        <span role="alert" className="mt-1 block text-sm text-danger">
          {props.error}
        </span>
      )}
    </label>
  );
}

export interface Column<T> {
  key: string;
  header: ReactNode;
  /** The cell; without it, `row[key]` as text. */
  render?: (row: T) => ReactNode;
  /** Classes of the column's header and cells (a width, `whitespace-nowrap`, ...). */
  className?: string;
  /** The column's name as plain text, shown before each cell when the table is stacked; defaults to `header` when it is a string. */
  label?: string;
}

/**
 * The frame of a table: on a narrow window a wide table scrolls sideways on
 * its own, at its natural width, and the page never does. Every table of
 * the portal sits directly in one (`Table` does). Positioned, so that an
 * absolutely placed descendant (a `sr-only` header label) scrolls with it
 * instead of widening the page. While more of the table is hidden on the
 * right, a shadow on that edge says it scrolls.
 */
export function TableScroll(props: { children: ReactNode; className?: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (el == null) return;
    const measure = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    if (observer != null) {
      observer.observe(el);
      if (el.firstElementChild != null) observer.observe(el.firstElementChild);
    } else window.addEventListener("resize", measure);
    return () => {
      el.removeEventListener("scroll", measure);
      if (observer != null) observer.disconnect();
      else window.removeEventListener("resize", measure);
    };
  }, []);
  return (
    <div className="relative">
      <div ref={frame} data-table-scroll="" data-more-right={more ? "" : undefined} className={`relative max-w-full overflow-x-auto ${props.className ?? ""}`}>
        {props.children}
      </div>
      {more && <div aria-hidden="true" data-scroll-shadow="" className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-linear-to-l from-black/25 to-transparent" />}
    </div>
  );
}

/*
 * Stacked rows (below `md`, unless `stack={false}`): each row becomes a block
 * of "column: value" lines, the header row is kept for screen readers only.
 * The column name comes from `data-label` through CSS, so the DOM text is the
 * same at every width.
 */
const STACK = {
  table: "max-md:block",
  thead: "max-md:sr-only",
  tbody: "max-md:block",
  tr: "max-md:block max-md:py-2",
  td: "max-md:flex max-md:gap-2 max-md:py-0.5 max-md:pr-0 max-md:before:min-w-28 max-md:before:shrink-0 max-md:before:font-medium max-md:before:text-muted max-md:before:content-[attr(data-label)]",
};

/** A plain data table; `empty` is shown when there is no row. Below `md` its rows stack (see `stack`). */
export function Table<T>(props: {
  columns: Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  empty?: ReactNode;
  caption?: ReactNode;
  /** Stack the rows on narrow screens (default true); false keeps the sideways scroll. */
  stack?: boolean;
}) {
  const { t } = useTranslation();
  if (props.rows.length === 0) return <p className="text-muted">{props.empty ?? t("kit.empty")}</p>;
  const s = props.stack === false ? { table: "", thead: "", tbody: "", tr: "", td: "" } : STACK;
  const label = (c: Column<T>) => c.label ?? (typeof c.header === "string" ? c.header : undefined);
  return (
    <TableScroll>
      <table className={`w-full border-collapse text-left ${s.table}`}>
        {props.caption != null && <caption className="mb-2 text-left text-muted">{props.caption}</caption>}
        <thead className={s.thead}>
          <tr className="border-b border-divider">
            {props.columns.map((c) => (
              <th key={c.key} scope="col" className={`py-1 pr-3 font-medium ${c.className ?? ""}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={s.tbody}>
          {props.rows.map((row) => (
            <tr key={props.rowKey(row)} className={`border-b border-divider ${s.tr}`}>
              {props.columns.map((c) => (
                <td key={c.key} data-label={label(c) || undefined} className={`py-1 pr-3 align-top ${c.className ?? ""} ${s.td}`}>
                  {c.render != null ? c.render(row) : String((row as Record<string, unknown>)[c.key] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
/** The open modals, the last one on top. */
const OPEN_MODALS: HTMLElement[] = [];

/**
 * A built-in modal dialog: overlay, title, Escape closes, focus moves into
 * it, stays in it (Tab and Shift+Tab cycle through its controls), and goes
 * back to where it was on close.
 */
export function Modal(props: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const { open, onClose } = props;
  // The latest `onClose`, so a new function at each render does not move the focus again.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const self = box.current;
    if (!open || self == null) return;
    OPEN_MODALS.push(self);
    // Only the dialog on top (a step-up prompt over a confirmation) handles keys and focus.
    const onTop = () => OPEN_MODALS[OPEN_MODALS.length - 1] === self;
    const before = document.activeElement as HTMLElement | null;
    const focusable = () => Array.from(self.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = self.querySelector<HTMLElement>("input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])");
    (first ?? self).focus();
    const onKey = (e: KeyboardEvent) => {
      if (!onTop()) return;
      if (e.key === "Escape") {
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusable();
      if (items.length === 0) {
        e.preventDefault();
        self.focus();
        return;
      }
      const at = items.indexOf(document.activeElement as HTMLElement);
      let next: HTMLElement | null = null;
      if (at === -1) next = e.shiftKey ? items[items.length - 1] : items[0];
      else if (e.shiftKey && at === 0) next = items[items.length - 1];
      else if (!e.shiftKey && at === items.length - 1) next = items[0];
      if (next != null) {
        e.preventDefault();
        next.focus();
      }
    };
    // Focus that lands behind the dialog (a click on the page, a script) comes back into it.
    const onFocusIn = (e: FocusEvent) => {
      if (onTop() && e.target instanceof Node && !self.contains(e.target)) (focusable()[0] ?? self).focus();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      const i = OPEN_MODALS.lastIndexOf(self);
      if (i !== -1) OPEN_MODALS.splice(i, 1);
      before?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
        // `wide`: an editor (a template, a value) rather than a question; it scrolls inside when taller than the window.
        className={`max-h-[90vh] w-full overflow-y-auto rounded border border-divider bg-card p-4 text-ink ${props.wide === true ? "max-w-3xl" : "max-w-md"}`}
      >
        <h2 id={titleId} className="mb-3 text-lg font-medium">
          {props.title}
        </h2>
        {props.children}
        {props.footer != null && <div className="mt-4 flex justify-end gap-2">{props.footer}</div>}
      </div>
    </div>
  );
}

export interface ConfirmOptions {
  title: ReactNode;
  message?: ReactNode;
  /** Label of the confirming button (default "Confirm"). */
  confirmLabel?: string;
  /** `danger` for an act that cannot be undone. */
  tone?: "primary" | "danger";
  /** The administrator must type this text first (an account name, a key) before confirming. */
  typeToConfirm?: string;
}

type ConfirmProps = ConfirmOptions & { open: boolean; onConfirm: () => void | Promise<void>; onCancel: () => void };

/** A confirmation as a built-in modal. `onConfirm` may be async: the buttons wait for it. */
export function ConfirmDialog(props: ConfirmProps) {
  // Mounted while open only, so the typed text starts empty each time.
  return props.open ? <ConfirmBody {...props} /> : null;
}

function ConfirmBody(props: ConfirmProps) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const blocked = props.typeToConfirm != null && typed !== props.typeToConfirm;
  return (
    <Modal
      open
      title={props.title}
      onClose={props.onCancel}
      footer={
        <>
          <Button variant="secondary" onClick={props.onCancel} disabled={busy}>
            {t("kit.cancel")}
          </Button>
          <Button
            variant={props.tone === "danger" ? "danger" : "primary"}
            disabled={busy || blocked}
            onClick={async () => {
              setBusy(true);
              try {
                await props.onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {props.confirmLabel ?? t("kit.confirm")}
          </Button>
        </>
      }
    >
      {props.message != null && <div className="mb-3">{props.message}</div>}
      {props.typeToConfirm != null && (
        <FormField label={t("kit.typeToConfirm", { text: props.typeToConfirm })}>
          <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </FormField>
      )}
    </Modal>
  );
}

/** A `<time>` element: UTC text (`formatTime`), the machine value in `dateTime`, the viewer's local time in `title`. */
export function Time(props: { ms: unknown; seconds?: boolean; fallback?: string }) {
  const at = asTimeMs(props.ms);
  if (at == null) return <>{props.fallback ?? "-"}</>;
  const d = new Date(at);
  return (
    <time dateTime={d.toISOString()} title={d.toLocaleString()}>
      {formatTime(at, { seconds: props.seconds })}
    </time>
  );
}

/** One core's part of a page (fan-out modules): its id and hosting as a heading, then the content. */
export function CoreSection(props: { core: CoreRef; children: ReactNode }) {
  const { t } = useTranslation();
  const { core } = props;
  return (
    <section aria-label={core.id} className="mb-4 rounded border border-divider bg-card p-4">
      <h2 className="mb-2 text-lg font-medium">
        {core.id}
        {core.hosting != null && <span className="ml-2 text-sm font-normal text-muted">{core.hosting}</span>}
        {core.joined === false ? (
          <span className="ml-2 text-sm font-normal text-danger">{t("kit.coreNotJoined")}</span>
        ) : (
          !core.available && <span className="ml-2 text-sm font-normal text-muted">{t("kit.coreClosed")}</span>
        )}
      </h2>
      {props.children}
    </section>
  );
}

/** What a module shows while it is not written yet. */
export function ModulePlaceholder(props: { title: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section>
      <h1 className="mb-2 text-2xl font-medium">{props.title}</h1>
      <p className="text-muted" data-module-placeholder="">
        {t("kit.placeholder")}
      </p>
    </section>
  );
}
