import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table; `planned` routes are not served by the server yet.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/observability", permission: "observability:read", planned: true, handle: notMocked },
    { method: "PUT", path: "admin/observability", permission: "observability:write", planned: true, stepUp: true, handle: notMocked },
    { method: "GET", path: "event-types-status", permission: "observability:read", handle: notMocked },
    { method: "GET", path: "audit-status", permission: "observability:read", handle: notMocked },
  ],
});
