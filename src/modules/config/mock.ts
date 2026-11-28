import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/platform-config", permission: "config:read", handle: notMocked },
    { method: "GET", path: "admin/platform-config/:key", permission: "config:read", handle: notMocked },
    { method: "PUT", path: "admin/platform-config/:key", permission: "config:write", handle: notMocked },
    { method: "DELETE", path: "admin/platform-config/:key", permission: "config:write", handle: notMocked },
  ],
});
