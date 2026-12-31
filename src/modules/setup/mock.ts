import { defineMock } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). The setup steps call
 * `setup/checks`, `setup/first-admin` and `setup/finish`, which the shell's
 * mock answers itself (they change the mock platform's state). Once the
 * platform is ready, an administrator session reads the same checks (the
 * after-setup checklist): answered here, as the core's shape.
 */
export const MOCK_READY_CHECKS = [
  { id: "config", status: "ok", title: "Administration configuration", detail: "The mock platform answers." },
  { id: "certificates", status: "info", title: "Certificates", detail: "letsEncrypt is off on the mock platform." },
  { id: "portal", status: "info", title: "Administration portal", detail: "Configured at https://portal.mock.test/ (outside the platform, portal.url)." },
  {
    id: "sign-in-pages",
    status: "warn",
    title: "Sign-in pages",
    detail: "oauth.consentUrl is not set: the OAuth authorization flow answers 500 (no consent page).",
  },
];

export default defineMock({
  setup: [],
  admin: [{ method: "GET", path: "setup/checks", permission: "setup:read", handle: () => ({ checks: MOCK_READY_CHECKS }) }],
});
