import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderModulePage } from "../config/testHarness";
import CertsPage from "./CertsPage";
import certsMock, { seedCerts, type CertsMockState } from "./mock";

describe("[PBCT] certificates", () => {
  it("[PBCT1] lists the certificates, a near expiry stands out, a renewal is confirmed", async () => {
    const h = renderModulePage(<CertsPage />, { mock: certsMock, permissions: ["certs:read", "certs:write"] });
    const row = (await screen.findByText("admin.mock.test")).closest("tr") as HTMLElement;
    expect(within(row).getByText("4 (renew soon)")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Renew admin.mock.test now" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Renew the certificate of admin.mock.test now?" })).getByRole("button", { name: "Renew" }));
    expect(await screen.findByText(/admin\.mock\.test renewed: valid until/)).toBeTruthy();
    const s = h.state as unknown as CertsMockState;
    expect(s.certs.find((c) => c.hostname === "admin.mock.test")!.expiresAt).toBeGreaterThan(Date.now() + 80 * 24 * 3600 * 1000);
  });

  it("[PBCT2] the renewer's refusal is shown as it says it", async () => {
    const state = { ...seedCerts(), renewError: "this core is not the certificate renewer" } as unknown as Record<string, unknown>;
    renderModulePage(<CertsPage />, { mock: certsMock, state, permissions: ["certs:read", "certs:write"] });
    fireEvent.click(await screen.findByRole("button", { name: "Renew *.mock.test now" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Renew" }));
    expect(await screen.findByText("The renewal failed: this core is not the certificate renewer")).toBeTruthy();
  });

  it("[PBCT3] without certs:write the list is read-only", async () => {
    renderModulePage(<CertsPage />, { mock: certsMock, permissions: ["certs:read"] });
    expect((await screen.findAllByText("Read-only")).length).toBe(2);
    expect(screen.queryByRole("button", { name: /Renew/ })).toBeNull();
  });
});
