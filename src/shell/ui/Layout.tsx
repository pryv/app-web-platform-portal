import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { brand, Logo } from "../../brand";
import { accountAppPage, Button, compareRelease, coresBehind, Modal, releaseOf, type CoreRef, type SpaceId } from "../../contract";
import type { NavItem } from "../registry";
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
  const navigate = useNavigate();
  // A sign-out by hand leaves the page for the space's home: the next account signs in there, not on a page of the previous one.
  // (After an idle sign-out the page stays: the same administrator usually comes back to it.)
  const signOutByHand = () => {
    navigate(SPACE_HOME[space]);
    shell.signOut();
  };
  // Cores of an earlier release than the newest listed: said above every admin page until dismissed (for this list).
  const { newest, behind } = coresBehind(shell.cores);
  const behindKey = behind.map((c) => `${c.id}@${c.release ?? ""}`).join(",");
  const [releasesDismissed, setReleasesDismissed] = useState<string | null>(null);
  const showReleases = space === "admin" && shell.session.status === "admin" && behind.length > 0 && newest != null && releasesDismissed !== behindKey;

  return (
    <div className="min-h-screen bg-body text-ink">
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-divider bg-card px-4 py-2 sm:py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Logo className="h-7 w-7 shrink-0 text-primary" />
          {/* On a phone the logo stands for the name: the header keeps to one or two short rows. */}
          <span className="font-medium max-sm:sr-only">{brand.portalName}</span>
          {spaces.length > 1 && (
            <nav aria-label={t("spaces.label")} className="flex gap-2 sm:ml-4">
              {spaces.map((s) => (
                <NavLink
                  key={s}
                  to={SPACE_HOME[s]}
                  end={s === "admin"}
                  className={() =>
                    `rounded px-2 py-1 ${s === space ? "bg-primary-fill text-white" : "text-muted hover:text-ink"}`
                  }
                >
                  {t(`spaces.${s}`)}
                </NavLink>
              ))}
            </nav>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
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
                    {coreOption(c, newest, t("core.earlier"))}
                  </option>
                ))}
              </select>
            </label>
          )}
          {account && space === "developer" && <PublisherSwitcher />}
          {account && (
            <>
              {shell.accountAppUrl != null ? (
                <AccountMenu
                  username={account.username}
                  accountAppUrl={shell.accountAppUrl}
                  myRoles={space === "admin" && shell.session.status === "admin"}
                  onSignOut={signOutByHand}
                />
              ) : space === "admin" && shell.session.status === "admin" ? (
                <NavLink to="/my-roles" className="text-sm text-muted hover:text-ink" data-testid="signed-in-as" title={t("myRoles.title")}>
                  {account.username}
                </NavLink>
              ) : (
                <span className="text-sm text-muted" data-testid="signed-in-as">
                  {account.username}
                </span>
              )}
              {/* With the account menu, Sign out is also its last item: on a phone the header keeps the menu only. */}
              <button
                type="button"
                onClick={signOutByHand}
                className={`rounded border border-divider px-2 py-1 text-sm ${shell.accountAppUrl != null ? "max-sm:hidden" : ""}`}
              >
                {t("common.signOut")}
              </button>
            </>
          )}
        </div>
      </header>
      {account && shell.storageBlocked && (
        <p role="note" data-testid="storage-blocked" className="border-b border-divider bg-warning px-4 py-2 text-sm">
          {t("session.storageBlocked")}
        </p>
      )}
      {showReleases && (
        <div role="note" data-testid="releases-differ" className="flex flex-wrap items-center justify-between gap-3 border-b border-divider bg-warning px-4 py-2 text-sm">
          <p>{t("releases.differ", { count: behind.length, newest, cores: behind.map((c) => `${c.id} (${c.release})`).join(", ") })}</p>
          <button type="button" onClick={() => setReleasesDismissed(behindKey)} className="rounded border border-divider bg-card px-2 py-1">
            {t("releases.dismiss")}
          </button>
        </div>
      )}
      {account && shell.idleWarning && <IdleWarning />}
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
      <div className="mx-auto flex max-w-(--layout-max) flex-col gap-6 px-4 py-6 md:flex-row">
        {/* Signed out, every developer page shows the sign-in: no navigation to pages it would only repeat. (The admin
            space lists nothing without an admin session, except the setup steps, which run before any account.) */}
        {nav.length > 0 && (account != null || space === "admin") && <SpaceNav label={t(`spaces.${space}`)} items={nav} />}
        <main className="min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
      <StepUpDialog />
    </div>
  );
}

/**
 * The navigation of the current space. Wide screens (`lg` and up, where the
 * page sits beside it): the list, kept in view while the page scrolls.
 * Narrower (where it would stack above the page): a "Menu" bar naming the
 * current page, closed by default, opening the list over the page. It closes
 * on a navigation, on Escape (focus back to the bar) and on a press outside.
 */
function SpaceNav(props: { label: string; items: NavItem[] }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  // Open on the page it was opened on: any navigation closes it, whatever started it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (value: boolean) => setOpenOn(value ? pathname : null);
  const rootRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const current = currentItem(props.items, pathname);

  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    (list?.querySelector<HTMLElement>('a[aria-current="page"]') ?? list?.querySelector<HTMLElement>("a"))?.focus();
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current != null && !rootRef.current.contains(e.target as Node)) setOpenOn(null);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpenOn(null);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    // Wide screens: the menu stays in view while the page scrolls, and scrolls on its own when taller than the window.
    <nav
      ref={rootRef}
      aria-label={props.label}
      className="max-md:relative md:sticky md:top-4 md:max-h-[calc(100vh-2rem)] md:w-(--layout-nav-width) md:shrink-0 md:self-start md:overflow-y-auto"
    >
      <button
        ref={buttonRef}
        type="button"
        data-testid="nav-menu-button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-3 rounded border border-divider bg-card px-3 py-2 text-left md:hidden"
      >
        <span className="min-w-0 truncate">
          <span className="font-medium">{t("navMenu.label")}</span>
          {current != null && <span className="text-muted">{` · ${t(current.label)}`}</span>}
        </span>
        <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      <ul
        ref={listRef}
        id={listId}
        data-testid="nav-menu-list"
        className={`space-y-1 max-md:absolute max-md:inset-x-0 max-md:z-20 max-md:mt-1 max-md:max-h-[70vh] max-md:overflow-y-auto max-md:rounded max-md:border max-md:border-divider max-md:bg-card max-md:p-2 max-md:shadow${open ? "" : " max-md:hidden"}`}
      >
        {props.items.map((item, i) => (
          <li key={`${item.moduleId}:${item.path}`}>
            {/* A group heading before the first entry of each group (entries come sorted, a group's entries together). */}
            {item.group != null && item.group !== props.items[i - 1]?.group && (
              <p data-nav-group="" className="mt-3 mb-1 px-2 text-sm text-muted">
                {t(item.group)}
              </p>
            )}
            <NavLink
              to={`/${item.to}`}
              // Only the exact page when another entry lives under this one's path (both would show active).
              end={props.items.some((other) => other !== item && other.to.startsWith(`${item.to}/`))}
              onClick={() => {
                // Also when the link is the current page (no navigation follows).
                if (!open) return;
                setOpen(false);
                buttonRef.current?.focus();
              }}
              className={({ isActive }) =>
                `block rounded px-2 py-1 ${isActive ? "bg-card font-medium text-primary max-md:bg-body" : "text-ink hover:bg-card max-md:hover:bg-body"}`
              }
            >
              {t(item.label)}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * One minute before the idle lock: a dialog that says so, with one button to
 * stay signed in (any click or key press counts as activity too).
 */
function IdleWarning() {
  const { t } = useTranslation();
  const shell = useShell();
  return (
    <Modal
      open
      title={t("session.idleWarningTitle")}
      onClose={shell.staySignedIn}
      // One button, which takes the focus: Enter keeps the session.
      footer={<Button onClick={shell.staySignedIn}>{t("session.staySignedIn")}</Button>}
    >
      <p>{t("session.idleWarning", { count: shell.local.idleMinutes })}</p>
    </Modal>
  );
}

/** The item NavLink marks active (the exact path, or a parent of it), the longest when several do. */
function currentItem(items: NavItem[], pathname: string): NavItem | null {
  const path = pathname.toLowerCase();
  let best: NavItem | null = null;
  let bestLength = -1;
  for (const item of items) {
    const to = `/${item.to}`.toLowerCase().replace(/(.)\/+$/, "$1");
    const end = to === "/" ? 1 : to.length;
    const active = path === to || (path.startsWith(to) && path.charAt(end) === "/");
    if (active && to.length > bestLength) {
      best = item;
      bestLength = to.length;
    }
  }
  return best;
}

const MENU_ITEM ="block w-full px-3 py-1.5 text-left text-sm text-ink hover:bg-body focus:bg-body focus:outline-none";

/**
 * The signed-in username, as a menu: "My roles" (admin session), the account
 * app's account pages (new tab), and Sign out (also kept as the header
 * button). Keyboard: Enter, Space or ArrowDown open it on its first item;
 * ArrowUp, ArrowDown, Home and End move; Escape closes it and focuses the
 * button again; Tab or a press outside closes it.
 */
function AccountMenu(props: { username: string; accountAppUrl: string; myRoles: boolean; onSignOut: () => void }) {
  const { t } = useTranslation();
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
              props.onSignOut();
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
    <div className="flex flex-wrap items-center gap-2 text-sm max-sm:order-last max-sm:w-full">
      {list.length === 0 && acting == null ? (
        <span role="status" data-testid="publisher-list-failed">
          {t("publisher.switcher.failed")}
        </span>
      ) : (
        <label className="flex min-w-0 items-center gap-2 max-sm:flex-1">
          {t("publisher.switcher.label")}
          <select
            value={opening ?? acting?.relId ?? ""}
            disabled={shell.selectingPublisher != null || refreshing}
            onChange={(e) => {
              const row = list.find((c) => c.relId === e.target.value);
              void shell.selectPublisher(row?.username ?? null, row?.relId);
            }}
            className="min-w-0 rounded border border-divider bg-body px-2 py-1 max-sm:flex-1"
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
        aria-label={t("publisher.switcher.refresh")}
        title={t("publisher.switcher.refresh")}
        className="min-h-8 min-w-8 rounded border border-divider px-2 py-1"
      >
        <span aria-hidden="true">↻</span>
      </button>
    </div>
  );
}

/** A core in the core select: its id, then its hosting and its release ("earlier release" when behind the newest listed). */
function coreOption(c: CoreRef, newest: string | null, earlier: string): string {
  const release = releaseOf(c);
  const details = [c.hosting, release != null && newest != null && compareRelease(release, newest) < 0 ? `${release}, ${earlier}` : release].filter(
    (d): d is string => d != null && d !== "",
  );
  return details.length > 0 ? `${c.id} (${details.join(", ")})` : c.id;
}

function spaceEnabled(space: SpaceId, shell: ReturnType<typeof useShell>): boolean {
  return shell.boot.status === "ready" && shell.boot.settings.spaces.includes(space);
}
