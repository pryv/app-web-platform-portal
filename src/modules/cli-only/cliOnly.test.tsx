import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderModulePage } from "../config/testHarness";
import CliOnlyPage from "./CliOnlyPage";
import cliMock from "./mock";

describe("[PBCL] what stays on the command line", () => {
  it("[PBCL1] adding a core: issue a bundle on the authority, join with it on the new host; no route is called", async () => {
    const h = renderModulePage(<CliOnlyPage />, { mock: cliMock });
    const addCore = await screen.findByRole("region", { name: "Add a core" });
    const commands = within(addCore).getAllByText(/^node bin\//).map((c) => c.textContent);
    expect(commands[0]).toBe("node bin/bootstrap.js new-core --id <core-id> --ip <public-ip> --hosting <hosting> --out <bundle-file>");
    expect(commands[1]).toMatch(/^node bin\/master\.js --bootstrap <bundle-file> --bootstrap-passphrase-file <passphrase-file>/);
    expect(h.calls).toEqual([]);
  });

  it("[PBCL2] every command is one tool of the core, without a comment or a chain", async () => {
    renderModulePage(<CliOnlyPage />, { mock: cliMock });
    const commands = (await screen.findAllByText(/^node bin\//)).map((c) => c.textContent ?? "");
    expect(commands.length).toBeGreaterThan(15);
    for (const c of commands) expect(c).not.toMatch(/#|&&|;|\|/);
  });

  it("[PBCL3] a command is copied", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderModulePage(<CliOnlyPage />, { mock: cliMock });
    fireEvent.click(await screen.findByRole("button", { name: "Copy node bin/migrate.js status" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("node bin/migrate.js status"));
    expect(await screen.findByText("Copied")).toBeTruthy();
  });
});
