import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/mail/templates", permission: "mail:read", handle: notMocked },
    { method: "GET", path: "admin/mail/templates/:type/:lang/:part", permission: "mail:read", handle: notMocked },
    { method: "PUT", path: "admin/mail/templates/:type/:lang/:part", permission: "mail:write", handle: notMocked },
    { method: "DELETE", path: "admin/mail/templates/:type/:lang/:part", permission: "mail:write", handle: notMocked },
    { method: "POST", path: "admin/mail/send-test", permission: "mail:write", handle: notMocked },
  ],
});
