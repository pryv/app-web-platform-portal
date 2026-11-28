import { defineModule } from "../../contract";
import en from "./locales/en.json";
import MailPage from "./MailPage";

/**
 * Admin space: Mail templates (list, read, write, delete) and a test mail.
 * Stub: the routes and requirements are final, the pages are placeholders.
 */
const mail = defineModule({
  id: "mail",
  space: "admin",
  nav: [
    { label: "mail:nav", path: "mail", order: 70 },
  ],
  routes: [
    { path: "mail", element: <MailPage /> },
  ],
  requires: { capabilities: ["mail"], permissions: ["mail:read"] },
  afterSetup: [
    { label: "mail:afterSetup.mail.label", hint: "mail:afterSetup.mail.hint", path: "mail", order: 30 },
  ],
  locales: { en },
});
export default mail;
