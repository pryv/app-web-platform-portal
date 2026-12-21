import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { MODULES } from "../modules";
import App from "./App";
import { MOCK_MFA_CODE, MockPortalApi } from "./api/mock";
import { DEFAULT_LOCAL_SETTINGS } from "./localSettings";
import { ShellProvider } from "./ShellProvider";

// jsdom applies no stylesheet: the narrow / wide split is the class contract
// (`lg:hidden` on the menu bar, `max-lg:hidden` on the closed list), and what
// these tests check besides the behaviour.

async function ownerOn(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ShellProvider api={new MockPortalApi()} apiRoot="https://reg.mock.test/" local={DEFAULT_LOCAL_SETTINGS} modules={MODULES}>
        <App modules={MODULES} />
      </ShellProvider>
    </MemoryRouter>,
  );
  fireEvent.change(await screen.findByLabelText("Username or email"), { target: { value: "owner" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "any-password" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.change(await screen.findByLabelText("Code"), { target: { value: MOCK_MFA_CODE } });
  fireEvent.click(screen.getByRole("button", { name: "Verify" }));
  await screen.findByRole("heading", { name: "Platform overview" });
  const nav = screen.getByRole("navigation", { name: "Administration" });
  const button = within(nav).getByTestId("nav-menu-button");
  const list = within(nav).getByTestId("nav-menu-list");
  return { nav, button, list };
}

const isClosed = (list: HTMLElement) => list.className.split(/\s+/).includes("max-lg:hidden");

describe("[PNAV] collapsible navigation on narrow windows", () => {
  it("[PNAV1] closed by default: a Menu bar naming the current page, controlling the hidden list; wide classes kept", async () => {
    const { button, list } = await ownerOn("/overview");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-controls")).toBe(list.id);
    expect(button.textContent).toContain("Menu");
    expect(button.textContent).toContain("Overview");
    // The bar exists only below `lg`; the list is hidden only below `lg`, so wide windows show the plain list.
    expect(button.className.split(/\s+/)).toContain("lg:hidden");
    expect(isClosed(list)).toBe(true);
    expect(list.className.split(/\s+/).some((c) => c === "hidden" || c === "lg:hidden")).toBe(false);
    expect(within(list).getByRole("link", { name: "Overview" })).toBeTruthy();
  });

  it("[PNAV2] the button toggles aria-expanded and the list; focus moves to the current page's link", async () => {
    const { button, list } = await ownerOn("/overview");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(isClosed(list)).toBe(false);
    expect(document.activeElement).toBe(within(list).getByRole("link", { name: "Overview" }));
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(isClosed(list)).toBe(true);
  });

  it("[PNAV3] Escape closes it and gives the focus back to the button", async () => {
    const { button, list } = await ownerOn("/overview");
    fireEvent.click(button);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(isClosed(list)).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it("[PNAV4] choosing a page navigates, closes it, names the new page, focus on the button", async () => {
    const { button, list } = await ownerOn("/overview");
    fireEvent.click(button);
    const other = within(list)
      .getAllByRole("link")
      .find((a) => a.getAttribute("aria-current") !== "page") as HTMLElement;
    const name = other.textContent as string;
    fireEvent.click(other);
    expect(other.getAttribute("aria-current")).toBe("page");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(isClosed(list)).toBe(true);
    expect(button.textContent).toContain(name);
    expect(document.activeElement).toBe(button);
  });

  it("[PNAV5] a navigation started elsewhere closes it too", async () => {
    const { button } = await ownerOn("/overview");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    // A plain click (no pointerdown): only the route change can close it.
    fireEvent.click(screen.getByRole("link", { name: "Developers" }));
    const devNav = await screen.findByRole("navigation", { name: "Developers" });
    expect(within(devNav).getByTestId("nav-menu-button").getAttribute("aria-expanded")).toBe("false");
  });

  it("[PNAV6] a press outside closes it, a press inside does not", async () => {
    const { button, list } = await ownerOn("/overview");
    fireEvent.click(button);
    fireEvent.pointerDown(list);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.pointerDown(document.body);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(isClosed(list)).toBe(true);
  });
});
