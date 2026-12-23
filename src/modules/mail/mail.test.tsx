import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { defineMock } from "../../contract/mock";
import { renderModulePage } from "../config/testHarness";
import MailPage from "./MailPage";
import mailMock, { type MailMockState } from "./mock";

const ALL = ["mail:read", "mail:write"];
const OWNER = [...ALL, "config:security"];

describe("[PBML] mail templates", () => {
  it("[PBML1] lists the stored templates; a template opens with its Pug text and is saved after a confirmation", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: OWNER });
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
    expect((h.state as unknown as MailMockState).templates.find((x) => x.type === "welcome-email" && x.part === "subject")?.pug).toBe("| Hello #{USERNAME}");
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
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: OWNER });
    fireEvent.click(await screen.findByRole("button", { name: "Delete welcome-email/en/html" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete the template welcome-email/en/html?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText(/built-in template applies again/)).toBeTruthy();
    expect((h.state as unknown as MailMockState).templates).toHaveLength(2);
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
    // The notice is drawn before the list is read: the list first, so that what it lacks is checked on it.
    const open = await screen.findByRole("button", { name: "Open welcome-email/en/html" });
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(screen.queryByRole("form", { name: "Send a test mail" })).toBeNull();
    fireEvent.click(open);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
    expect(((await screen.findByLabelText(/Template \(Pug\)/)) as HTMLTextAreaElement).readOnly).toBe(true);
  });

  it("[PBML6] without config:security a mail that carries a one-time secret is read-only, with the reason; the others stay editable", async () => {
    renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL });
    const welcome = (await screen.findByRole("button", { name: "Open welcome-email/en/html" })).closest("tr") as HTMLElement;
    expect(within(welcome).getByText("Carries a one-time secret: owner only")).toBeTruthy();
    expect(within(welcome).getByText("Needs config:security")).toBeTruthy();
    expect(within(welcome).queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(within(welcome).getByRole("button", { name: "Open welcome-email/en/html" }).textContent).toBe("View");
    const mfa = screen.getByRole("button", { name: "Open mfa-change/en/subject" }).closest("tr") as HTMLElement;
    expect(within(mfa).getByRole("button", { name: "Delete mfa-change/en/subject" })).toBeTruthy();
    fireEvent.click(within(welcome).getByRole("button", { name: "Open welcome-email/en/html" }));
    const form = await screen.findByRole("form", { name: "Template welcome-email/en/html" });
    expect((within(form).getByLabelText(/Template \(Pug\)/) as HTMLTextAreaElement).readOnly).toBe(true);
    expect(within(form).getByTestId("secret-note").textContent).toMatch(/needs config:security \(the owner\) and a confirmed sign-in/);
    expect(within(form).queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("[PBML7] the owner stores a secret template with a recent second factor; without one the core's refusal is shown", async () => {
    let fresh = false;
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: OWNER, stepUpFresh: () => fresh });
    fireEvent.click(await screen.findByRole("button", { name: "Open welcome-email/en/subject" }));
    const form = await screen.findByRole("form", { name: "Template welcome-email/en/subject" });
    expect(within(form).getByTestId("secret-note").textContent).toMatch(/you will be asked to confirm your sign-in/);
    fireEvent.change(within(form).getByLabelText(/Template \(Pug\)/), { target: { value: "| Hi #{USERNAME}" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Store the template welcome-email/en/subject?" })).getByRole("button", { name: "Store it" }));
    expect(await screen.findByText("This change needs a confirmed sign-in: confirm your sign-in, then try again.")).toBeTruthy();
    expect((h.state as unknown as MailMockState).templates.find((x) => x.type === "welcome-email" && x.part === "subject")?.pug).toBe("| Welcome to the platform, #{USERNAME}");
    fresh = true;
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Store the template welcome-email/en/subject?" })).getByRole("button", { name: "Store it" }));
    expect(await screen.findByText("welcome-email/en/subject stored.")).toBeTruthy();
  });

  it("[PBML8] a template naming a secret in another mail is refused by the core for an operator: the reason is shown", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL });
    fireEvent.click(await screen.findByRole("button", { name: "Open mfa-change/en/subject" }));
    const form = await screen.findByRole("form", { name: "Template mfa-change/en/subject" });
    fireEvent.change(within(form).getByLabelText(/Template \(Pug\)/), { target: { value: "| Reset: #{RESET_TOKEN}" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Store the template mfa-change/en/subject?" })).getByRole("button", { name: "Store it" }));
    expect(await screen.findByText(/is changed with the owner's permission config:security/)).toBeTruthy();
    expect((h.state as unknown as MailMockState).templates.find((x) => x.type === "mfa-change")?.pug).toBe("| Your second factor changed");
  });

  it("[PBML9] a core that does not mark its templates (an older release) does not gate them", async () => {
    const list = mailMock.admin!.find((r) => r.method === "GET" && r.path === "admin/mail/templates")!;
    const older = defineMock({
      ...mailMock,
      admin: mailMock.admin!.map((r) =>
        r !== list ? r : { ...r, handle: (call) => ({ templates: (list.handle(call) as { templates: Array<Record<string, unknown>> }).templates.map(({ type, lang, part, length }) => ({ type, lang, part, length })) }) },
      ),
    });
    renderModulePage(<MailPage />, { mock: older, permissions: ALL });
    expect(await screen.findByRole("button", { name: "Delete welcome-email/en/html" })).toBeTruthy();
    expect(screen.queryByText("Needs config:security")).toBeNull();
  });

  it("[PBML13] the editor: Cancel then Save, Save held until the text changes; a subject is one line", async () => {
    renderModulePage(<MailPage />, { mock: mailMock, permissions: OWNER });
    fireEvent.click(await screen.findByRole("button", { name: "Open welcome-email/en/subject" }));
    const form = await screen.findByRole("form", { name: "Template welcome-email/en/subject" });
    const field = within(form).getByLabelText(/Template \(Pug\)/);
    expect(field.tagName).toBe("INPUT");
    const buttons = within(form).getAllByRole("button").map((b) => b.textContent);
    expect(buttons.slice(-2)).toEqual(["Cancel", "Save"]);
    const save = within(form).getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "| Hello" } });
    expect(save.disabled).toBe(false);
    fireEvent.change(field, { target: { value: "| Welcome to the platform, #{USERNAME}" } });
    expect(save.disabled).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form", { name: "Template welcome-email/en/subject" })).toBeNull());
    // The html part keeps the multi-line editor.
    fireEvent.click(screen.getByRole("button", { name: "Open welcome-email/en/html" }));
    expect((await screen.findByLabelText(/Template \(Pug\)/)).tagName).toBe("TEXTAREA");
  });

  it("[PBML14] the page points to where mail is switched on and delivered; a deletion says how to undo it", async () => {
    renderModulePage(<MailPage />, { mock: mailMock, permissions: OWNER });
    expect((await screen.findByRole("link", { name: "Platform configuration, Mail" })).getAttribute("href")).toBe("/config?section=mail");
    expect(screen.getByRole("link", { name: "Platform configuration, Per core" }).getAttribute("href")).toBe("/config?tab=per-core");
    fireEvent.click(await screen.findByRole("button", { name: "Delete welcome-email/en/html" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete the template welcome-email/en/html?" });
    expect(within(dialog).getByText(/^Undo: add the template again/)).toBeTruthy();
  });

  it("[PBML10] a stored template the core does not use says why", async () => {
    const state = mailMock.seed!() as unknown as MailMockState;
    state.templates.push({ type: "mfa-change", lang: "fr", part: "html", pug: "- var x = 1" });
    renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL, state: state as unknown as Record<string, unknown> });
    const row = (await screen.findByRole("button", { name: "Open mfa-change/fr/html" })).closest("tr") as HTMLElement;
    expect(within(row).getByText(/Not in use: the core refused it, the built-in template is sent instead\. line 1: code is not allowed/)).toBeTruthy();
  });

  it("[PBML11] the mock follows the core: a dry run asks no second factor; the owner refusal comes before the template's problems", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: ALL, stepUpFresh: () => false });
    await screen.findByRole("button", { name: "Open mfa-change/en/subject" });
    await expect(h.call("admin", "admin/mail/templates/reset-password/en/html", { method: "PUT", body: JSON.stringify({ pug: "- x" }) })).rejects.toMatchObject({
      status: 403,
      data: { permission: "config:security" },
    });
    expect(await h.call("admin", "admin/mail/templates/mfa-change/en/html", { method: "PUT", body: JSON.stringify({ pug: "p ok", validateOnly: true }) })).toMatchObject({ valid: true, sensitive: false });
    await expect(h.call("admin", "admin/mail/templates/welcome-email/en/html", { method: "DELETE" })).rejects.toMatchObject({ status: 403 });
  });

  it("[PBML12] the mock follows the core: the owner's dry run of a secret template asks no second factor, the write does", async () => {
    const h = renderModulePage(<MailPage />, { mock: mailMock, permissions: OWNER, stepUpFresh: () => false });
    await screen.findByRole("button", { name: "Open mfa-change/en/subject" });
    const path = "admin/mail/templates/reset-password/en/html";
    expect(await h.call("admin", path, { method: "PUT", body: JSON.stringify({ pug: "p #{RESET_TOKEN}", validateOnly: true }) })).toMatchObject({
      sensitive: true,
      stepUp: true,
      secretLocals: ["RESET_TOKEN"],
    });
    await expect(h.call("admin", path, { method: "PUT", body: JSON.stringify({ pug: "p #{RESET_TOKEN}" }) })).rejects.toMatchObject({ status: 403, data: { stepUp: true } });
  });
});
