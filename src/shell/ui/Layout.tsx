import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router-dom";
import { brand, Logo } from "../../brand";
import { accountAppPage, type SpaceId } from "../../contract";
import { useShell } from "../shellContext";
import { useNav, useSpace } from "./hooks";
import StepUpDialog from "./StepUp";

const SPACE_HOME: Record<SpaceId, string> = { admin: "/", developer: "/developer" };

/** Header (spaces, core switcher, account), the current space's navigation, and the page. */
export default function Layout() {
  const { t } = useTranslation();
  const shell = useShell();
  const space = useSpace();
  const nav = useNav(space);
  const spaces = (["admin", "developer"] as const).filter((s) => spaceEnabled(s, shell));
  const account = shell.session.status === "account" || shell.session.status === "admin" ? shell.session.account : null;
  const accountName = account?.username ?? null;
  const { loadControlled } = shell;
  // The accounts to act for are read on the first entry into the developer space.
  useEffect(() => {
    if (space === "developer" && accountName != null) loadControlled();
  }, [space, accountName, loadControlled]);
  const acting = space === "developer" ? (shell.publisher?.acting ?? null) : null;

  return (
    <div className="min-h-screen bg-body text-ink">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-divider bg-card px-4 py-3">
        <div className="flex items-center gap-3">
          <Logo className="h-7 w-7 text-primary" />
          <span className="font-medium">{brand.portalName}</span>
          {spaces.length > 1 && (
            <nav aria-label={t("spaces.label")} className="ml-4 flex gap-2">
              {spaces.map((s) => (
                <NavLink
                  key={s}
                  to={SPACE_HOME[s]}
                  end={s === "admin"}
                  className={() =>
                    `rounded px-2 py-1 ${s === space ? "bg-primary text-white" : "text-muted hover:text-ink"}`
                  }
                >
                  {t(`spaces.${s}`)}
                </NavLink>
              ))}
            </nav>
          )}
        </div>
        <div className="flex items-center gap-3">
          {space === "admin" && shell.cores.length > 1 && (
            <label className="flex items-center gap-2 text-sm">
              {t("core.label")}
              <select
                value={shell.core?.id ?? ""}
                onChange={(e) => shell.selectCore(e.target.value)}
                className="rounded border border-divider bg-body px-2 py-1"
              >
                {shell.cores.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.hosting ? `${c.id} (${c.hosting})` : c.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {account && space === "developer" && <PublisherSwitcher />}
          {account && (
            <>
              {shell.accountAppUrl != null ? (
                <AccountMenu username={account.username} accountAppUrl={shell.accountAppUrl} myRoles={space === "admin" && shell.session.status === "admin"} />
              ) : space === "admin" && shell.session.status === "admin" ? (
                <NavLink to="/my-roles" className="text-sm text-muted hover:text-ink" data-testid="signed-in-as" title={t("myRoles.title")}>
                  {account.username}
                </NavLink>
              ) : (
                <span className="text-sm text-muted" data-testid="signed-in-as">
                  {account.username}
                </span>
              )}
              <button type="button" onClick={() => shell.signOut()} className="rounded border border-divider px-2 py-1 text-sm">
                {t("common.signOut")}
              </button>
            </>
          )}
        </div>
      </header>
      {account && acting != null && shell.publisher != null && (
        <div role="status" data-testid="acting-banner" className="flex flex-wrap items-center justify-between gap-3 border-b border-divider bg-warning px-4 py-2">
          <p>
            <Trans
              i18nKey="acting.banner.text"
              values={{ account: shell.publisher.username, delegate: acting.delegateUsername }}
              components={{ strong: <strong /> }}
            />
          </p>
          <button type="button" onClick={() => void shell.selectPublisher(null)} className="rounded border border-divider bg-card px-2 py-1 text-sm">
            {t("acting.banner.back")}
          </button>
        </div>
      )}
      {account && space === "developer" && shell.actingNotice != null && (
        <div role="alert" data-testid="acting-notice" className="flex flex-wrap items-center justify-between gap-3 border-b border-divider bg-card px-4 py-2">
          <p>
            {shell.actingNotice.kind === "ended"
              ? t("acting.ended", { account: shell.actingNotice.username })
              : shell.actingNotice.kind === "gone"
                ? t("acting.gone", { account: shell.actingNotice.username })
                : shell.actingNotice.message != null
                ? t("acting.failedWhy", { account: shell.actingNotice.username, message: shell.actingNotice.message })
                : t("acting.failed", { account: shell.actingNotice.username })}
          </p>
          <button type="button" onClick={shell.dismissActingNotice} className="rounded border border-divider px-2 py-1 text-sm">
            {t("acting.dismiss")}
          </button>
        </div>
      )}
      <div className="mx-auto flex max-w-(--layout-max) flex-col gap-6 px-4 py-6 lg:flex-row">
        {nav.length > 0 && (
          // Wide screens: the menu stays in view while the page scrolls, and scrolls on its own when taller than the window.
          <nav
            aria-label={t(`spaces.${space}`)}
            className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:w-(--layout-nav-width) lg:shrink-0 lg:self-start lg:overflow-y-auto"
          >
            <ul className="space-y-1">
              {nav.map((item) => (
                <li key={`${item.moduleId}:${item.path}`}>
                  <NavLink
                    to={`/${item.to}`}
                    className={({ isActive }) =>
                      `block rounded px-2 py-1 ${isActive ? "bg-card font-medium text-primary" : "text-ink hover:bg-card"}`
                    }
                  >
                    {t(item.label)}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <main className="min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
      <StepUpDialog />
    </div>
  );
}

const MENU_ITEM = "block w-full px-3 py-1.5 text-left text-sm text-ink hover:bg-body focus:bg-body focus:outline-none";

/**
 * The signed-in username, as a menu: "My roles" (admin session), the account
 * app's account pages (new tab), and Sign out (also kept as the header
 * button). Keyboard: Enter, Space or ArrowDown open it on its first item;
 * ArrowUp, ArrowDown, Home and End move; Escape closes it and focuses the
 * button again; Tab or a press outside closes it.
 */
function AccountMenu(props: { username: string; accountAppUrl: string; myRoles: boolean }) {
  const { t } = useTranslation();
  const shell = useShell();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const label = t("accountMenu.label", { username: props.username });

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current != null && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (e.key === "ArrowDown" && e.target === buttonRef.current) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const move = (i: number) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "ArrowDown") move(at + 1);
    else if (e.key === "ArrowUp") move(at < 0 ? -1 : at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(-1);
    else if (e.key === "Tab") setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={buttonRef}
        type="button"
        data-testid="signed-in-as"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className="rounded px-2 py-1 text-sm text-muted hover:text-ink"
      >
        {props.username} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className="absolute right-0 z-20 mt-1 min-w-56 rounded border border-divider bg-card py-1 shadow"
        >
          {props.myRoles && (
            <NavLink to="/my-roles" role="menuitem" tabIndex={-1} className={MENU_ITEM} onClick={() => close(false)}>
              {t("myRoles.title")}
            </NavLink>
          )}
          <a
            href={accountAppPage(props.accountAppUrl, "", props.username)}
            target="_blank"
            rel="noopener noreferrer"
            role="menuitem"
            tabIndex={-1}
            className={MENU_ITEM}
            onClick={() => close(false)}
          >
            {t("accountMenu.openAccount")} <span className="text-muted">{t("accountMenu.newTab")}</span>
          </a>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={MENU_ITEM}
            onClick={() => {
              setOpen(false);
              shell.signOut();
            }}
          >
            {t("common.signOut")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Developer space: the publisher account the developer pages act on, when
 * the signed-in account is a delegate of other accounts. The choice is never
 * read from the address.
 */
function PublisherSwitcher() {
  const { t } = useTranslation();
  const shell = useShell();
  const [refreshing, setRefreshing] = useState(false);
  const own = shell.session.status === "account" || shell.session.status === "admin" ? shell.session.account.username : "";
  const list = shell.controlled ?? [];
  const acting = shell.publisher?.acting ?? null;
  if (list.length === 0 && acting == null && !shell.controlledFailed) return null;
  const twice = (name: string) => list.filter((c) => c.username === name).length > 1;
  // Options are relationships (two may share a username on different hosts).
  const opening = shell.selectingPublisher != null ? list.find((c) => c.username === shell.selectingPublisher)?.relId : undefined;
  return (
    <div className="flex items-center gap-2 text-sm">
      {list.length === 0 && acting == null ? (
        <span role="status" data-testid="publisher-list-failed">
          {t("publisher.switcher.failed")}
        </span>
      ) : (
        <label className="flex items-center gap-2">
          {t("publisher.switcher.label")}
          <select
            value={opening ?? acting?.relId ?? ""}
            disabled={shell.selectingPublisher != null || refreshing}
            onChange={(e) => {
              const row = list.find((c) => c.relId === e.target.value);
              void shell.selectPublisher(row?.username ?? null, row?.relId);
            }}
            className="rounded border border-divider bg-body px-2 py-1"
            data-testid="publisher-switcher"
          >
            <option value="">{t("publisher.switcher.own", { username: own })}</option>
            {list.map((c) => (
              <option key={c.relId} value={c.relId}>
                {twice(c.username) && c.hostSlug != null ? `${c.username} (${c.hostSlug})` : c.username}
              </option>
            ))}
          </select>
        </label>
      )}
      {shell.selectingPublisher != null && <span role="status">{t("publisher.switcher.opening", { account: shell.selectingPublisher })}</span>}
      <button
        type="button"
        disabled={refreshing || shell.selectingPublisher != null}
        onClick={() => {
          setRefreshing(true);
          void shell.refreshControlled().finally(() => setRefreshing(false));
        }}
        className="rounded border border-divider px-2 py-1"
      >
        {t("publisher.switcher.refresh")}
      </button>
    </div>
  );
}

function spaceEnabled(space: SpaceId, shell: ReturnType<typeof useShell>): boolean {
  return shell.boot.status === "ready" && shell.boot.settings.spaces.includes(space);
}
