import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/erasures", permission: "erasures:read", handle: notMocked },
    { method: "POST", path: "admin/erasures/lookup", permission: "erasures:read", handle: notMocked },
  ],
});
