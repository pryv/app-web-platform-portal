import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/ext-id-ns", permission: "extId:read", handle: notMocked },
    { method: "GET", path: "admin/ext-id-ns/:namespace", permission: "extId:read", handle: notMocked },
    { method: "PUT", path: "admin/ext-id-ns/:namespace", permission: "extId:write", handle: notMocked },
    { method: "DELETE", path: "admin/ext-id-ns/:namespace", permission: "extId:write", handle: notMocked },
  ],
});
