import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderModulePage } from "../config/testHarness";
import MailPage from "./MailPage";
import mailMock, { type MailMockState } from "./mock";

const ALL = ["mail:read", "mail:write"];

describe("[PBML] mail templates", () => {
  it("[PBML1] lists the stored templates; a template opens with its Pug text and is saved after a confirmation", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Open welcome-email/en/subject" }));
    const form = await screen.findByRole("form", { name: "Template welcome-email/en/subject" });
    const text = within(form).getByLabelText(/Template \(Pug\)/) as HTMLTextAreaElement;
    expect(text.value).toBe("| Welcome to the platform, #{USERNAME}");
    // The form opens below the list: it takes the focus (and is scrolled into view).
    await waitFor(() => expect(document.activeElement).toBe(text));
    fireEvent.change(text, { target: { value: "| Hello #{USERNAME}" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Store the template welcome-email/en/subject?" })).getByRole("button", { name: "Store it" }));
    expect(await screen.findByText("welcome-email/en/subject stored.")).toBeTruthy();
    expect((h.state as unknown as MailMockState).templates.find((x) => x.part === "subject")?.pug).toBe("| Hello #{USERNAME}");
  });

  it("[PBML2] a template with code is refused with the core's reasons", async () => {
    renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Add a template" }));
    const form = await screen.findByRole("form", { name: "New template" });
    fireEvent.change(within(form).getByLabelText("Language", { exact: false }), { target: { value: "fr" } });
    fireEvent.change(within(form).getByLabelText(/Template \(Pug\)/), { target: { value: "- var x = process.env" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within((await screen.findAllByRole("dialog")).at(-1) as HTMLElement).getByRole("button", { name: "Store it" }));
    expect(await screen.findByText(/The core refused the template: line 1: code is not allowed/)).toBeTruthy();
  });

  it("[PBML3] deleting a stored template is confirmed and gives the built-in one back", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Delete welcome-email/en/html" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete the template welcome-email/en/html?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/built-in template applies again/)).toBeTruthy();
    expect((h.state as unknown as MailMockState).templates).toHaveLength(1);
  });

  it("[PBML4] a test mail is confirmed with its recipient", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL });
    const form = await screen.findByRole("form", { name: "Send a test mail" });
    fireEvent.change(within(form).getByLabelText("Recipient address"), { target: { value: "ops@example.com" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Send a test mail to ops@example.com?" })).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("The test mail was sent to ops@example.com.")).toBeTruthy();
    expect((h.state as unknown as MailMockState).sent).toEqual([{ type: "welcome-email", lang: "en", recipient: "ops@example.com" }]);
  });

  it("[PBML5] without mail:write: templates can be read, nothing can be changed or sent", async () => {
    renderModulePage(<MailPage />, { mock: mailMock, permissions: ["mail:read"] });
    expect(await screen.findByText(/not change them \(mail:write\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(screen.queryByRole("form", { name: "Send a test mail" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open welcome-email/en/html" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
    expect(((await screen.findByLabelText(/Template \(Pug\)/)) as HTMLTextAreaElement).readOnly).toBe(true);
  });
});
