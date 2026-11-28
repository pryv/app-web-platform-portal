import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/users", permission: "users:read", handle: notMocked },
    { method: "GET", path: "user-info/:username", permission: "users:read", handle: notMocked },
    { method: "DELETE", path: "users/:username/mfa", permission: "users:resetMfa", handle: notMocked },
    { method: "DELETE", path: "users/:username", permission: "users:delete", handle: notMocked },
    { method: "POST", path: "admin/ext-id/release", permission: "extId:release", handle: notMocked },
    { method: "POST", path: "admin/auto-deletion/clear", permission: "autoDeletion:clear", handle: notMocked },
  ],
});
