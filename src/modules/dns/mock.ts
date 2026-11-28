import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table; `planned` routes are not served by the server yet.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/dns/records", permission: "dns:read", planned: true, handle: notMocked },
    { method: "POST", path: "admin/dns/records", permission: "dns:write", planned: true, handle: notMocked },
    { method: "DELETE", path: "admin/dns/records/:subdomain", permission: "dns:write", planned: true, handle: notMocked },
  ],
});
