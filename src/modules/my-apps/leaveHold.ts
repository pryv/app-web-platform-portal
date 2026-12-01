import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * A link click that leaves the page: a plain click on a same-origin link
 * opened in this tab (the portal's own links and navigation), or null.
 */
function leavingLink(ev: MouseEvent): HTMLAnchorElement | null {
  if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return null;
  const target = ev.target instanceof Element ? ev.target : null;
  const a = target?.closest("a[href]");
  if (!(a instanceof HTMLAnchorElement)) return null;
  if ((a.target !== "" && a.target !== "_self") || a.hasAttribute("download")) return null;
  try {
    return new URL(a.href, window.location.href).origin === window.location.origin ? a : null;
  } catch {
    return null;
  }
}

/**
 * While `active` (a one-time secret is shown): the browser asks before the
 * tab is closed or reloaded, and a click on a link of the portal that leaves
 * the page (outside `inside`) asks `ask()` first, then follows the link when
 * confirmed. The browser's back and forward buttons are not held. Used by the
 * developer pages (a client secret) and by the administration's invitation
 * tokens.
 */
export function useLeaveHold(active: boolean, ask: () => Promise<boolean>, inside?: RefObject<HTMLElement | null>): void {
  const allowed = useRef(false);
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current = ask;
  });
  useEffect(() => {
    if (!active) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [active]);
  // Registered and removed in the commit, so a confirmed click repeated
  // below, or any click once the hold ends, passes.
  useLayoutEffect(() => {
    if (!active) return;
    const hold = (ev: MouseEvent) => {
      if (allowed.current) return;
      const a = leavingLink(ev);
      if (a == null || inside?.current?.contains(a)) return;
      ev.preventDefault();
      ev.stopPropagation();
      void askRef.current().then((ok) => {
        if (!ok) return;
        allowed.current = true;
        try {
          a.click();
        } finally {
          allowed.current = false;
        }
      });
    };
    document.addEventListener("click", hold, true);
    return () => document.removeEventListener("click", hold, true);
  }, [active, inside]);
}
