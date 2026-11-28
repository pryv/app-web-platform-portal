import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/roles", permission: "roles:read", handle: notMocked },
    { method: "GET", path: "admin/roles/by-username/:username", permission: "roles:read", handle: notMocked },
    { method: "GET", path: "admin/roles/:userId", permission: "roles:read", handle: notMocked },
    { method: "PUT", path: "admin/roles/:userId", permission: "roles:grant", handle: notMocked },
    { method: "DELETE", path: "admin/roles/:userId", permission: "roles:grant", handle: notMocked },
    { method: "POST", path: "admin/claim-codes", permission: "claimCodes:mint", handle: notMocked },
  ],
});
