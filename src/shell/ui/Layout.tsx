import { useTranslation } from "react-i18next";
import { NavLink, Outlet } from "react-router-dom";
import { brand, Logo } from "../../brand";
import type { SpaceId } from "../../contract";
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
          {account && (
            <>
              {space === "admin" && shell.session.status === "admin" ? (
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
      <div className="mx-auto flex max-w-(--layout-max) flex-col gap-6 px-4 py-6 lg:flex-row">
        {nav.length > 0 && (
          <nav aria-label={t(`spaces.${space}`)} className="lg:w-(--layout-nav-width) lg:shrink-0">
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

function spaceEnabled(space: SpaceId, shell: ReturnType<typeof useShell>): boolean {
  return shell.boot.status === "ready" && shell.boot.settings.spaces.includes(space);
}
