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
import type { CoreRef } from "./types";

/**
 * The portal's small UI kit, for modules: buttons, form fields, a table, a
 * built-in modal and confirmation dialog, a per-core section. Styled with the
 * theme tokens; nothing here sets an inline style (the core's CSP has no
 * `unsafe-inline`). Never use `window.confirm`, `alert` or `prompt`: use
 * `ConfirmDialog` or `useConfirm()`.
 */

const BUTTON: Record<"primary" | "secondary" | "danger", string> = {
  primary: "bg-primary text-white",
  secondary: "border border-divider bg-card text-ink",
  danger: "bg-danger text-white",
};

export function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BUTTON }) {
  const { variant = "primary", className = "", type = "button", ...rest } = props;
  return <button type={type} className={`rounded px-3 py-1.5 disabled:opacity-60 ${BUTTON[variant]} ${className}`} {...rest} />;
}

const NOTICE: Record<"info" | "warning" | "danger" | "success", string> = {
  info: "border-divider bg-card",
  warning: "border-divider bg-warning",
  danger: "border-danger bg-card text-danger",
  success: "border-divider bg-card",
};

/** A short message in the page flow. `danger` is announced (`role="alert"`), the others are a status. */
export function Notice(props: { tone?: keyof typeof NOTICE; children: ReactNode }) {
  const tone = props.tone ?? "info";
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={`mb-3 rounded border px-3 py-2 ${NOTICE[tone]}`}>
      {props.children}
    </div>
  );
}

const FIELD = "mt-1 block w-full rounded border border-divider bg-body px-2 py-1 disabled:opacity-60";

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const { className = "", ...rest } = props;
  return <input className={`${FIELD} ${className}`} {...rest} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  const { className = "", ...rest } = props;
  return <select className={`${FIELD} ${className}`} {...rest} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = "", ...rest } = props;
  return <textarea className={`${FIELD} ${className}`} {...rest} />;
}

/** A labelled field: the label wraps the control, the hint and the error follow it. */
export function FormField(props: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <label className="mb-3 block">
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
}

/**
 * The frame of a table: on a narrow window a wide table scrolls sideways on
 * its own, at its natural width, and the page never does. Every table of
 * the portal sits directly in one (`Table` does). Positioned, so that an
 * absolutely placed descendant (a `sr-only` header label) scrolls with it
 * instead of widening the page.
 */
export function TableScroll(props: { children: ReactNode; className?: string }) {
  return (
    <div data-table-scroll="" className={`relative max-w-full overflow-x-auto ${props.className ?? ""}`}>
      {props.children}
    </div>
  );
}

/** A plain data table; `empty` is shown when there is no row. */
export function Table<T>(props: { columns: Column<T>[]; rows: readonly T[]; rowKey: (row: T) => string; empty?: ReactNode; caption?: ReactNode }) {
  const { t } = useTranslation();
  if (props.rows.length === 0) return <p className="text-muted">{props.empty ?? t("kit.empty")}</p>;
  return (
    <TableScroll>
      <table className="w-full border-collapse text-left">
        {props.caption != null && <caption className="mb-2 text-left text-muted">{props.caption}</caption>}
        <thead>
          <tr className="border-b border-divider">
            {props.columns.map((c) => (
              <th key={c.key} scope="col" className={`py-1 pr-3 font-medium ${c.className ?? ""}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={props.rowKey(row)} className="border-b border-divider">
              {props.columns.map((c) => (
                <td key={c.key} className={`py-1 pr-3 align-top ${c.className ?? ""}`}>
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
