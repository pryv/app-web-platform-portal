import { useLocation } from "react-router-dom";
import type { SpaceId } from "../../contract";
import { evaluateGate } from "../gates";
import { navItems, type NavItem } from "../registry";
import { useShell } from "../shellContext";

/** The space of the current route: `developer/...` is the developer space, the rest is admin. */
export function useSpace(): SpaceId {
  const { pathname } = useLocation();
  return pathname === "/developer" || pathname.startsWith("/developer/") ? "developer" : "admin";
}

export function useSpaceEnabled(space: SpaceId): boolean {
  const { boot } = useShell();
  return boot.status === "ready" && boot.settings.spaces.includes(space);
}

/** The visible nav entries of a space, given the gates. */
export function useNav(space: SpaceId): NavItem[] {
  const shell = useShell();
  if (shell.boot.status !== "ready") return [];
  const { setup } = shell.boot;
  const byId = new Map(shell.modules.map((m) => [m.id, m]));
  return navItems(shell.modules, space).filter((item) => {
    const m = byId.get(item.moduleId);
    if (m == null) return false;
    return evaluateGate(m, { spaceEnabled: true, setup, context: shell.context, debug: shell.debug }).visible;
  });
}
