import { defineMock, notMocked } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). Method, path and
 * permission follow the server's route table.
 * Replace `notMocked` with handlers answering the server's shapes.
 */
export default defineMock({
  admin: [
    { method: "GET", path: "admin/oauth/clients", permission: "oauthClients:read", handle: notMocked },
    { method: "GET", path: "admin/oauth/clients/:clientId", permission: "oauthClients:read", handle: notMocked },
    { method: "POST", path: "admin/oauth/clients/:clientId/approve", permission: "oauthClients:review", handle: notMocked },
    { method: "POST", path: "admin/oauth/clients/:clientId/unvalidate", permission: "oauthClients:review", handle: notMocked },
    { method: "POST", path: "admin/oauth/clients/:clientId/suspend", permission: "oauthClients:review", handle: notMocked },
    { method: "POST", path: "admin/oauth/clients/:clientId/resume", permission: "oauthClients:review", handle: notMocked },
    { method: "GET", path: "admin/oauth/publishers", permission: "publishers:read", handle: notMocked },
    { method: "GET", path: "admin/oauth/publishers/:userId", permission: "publishers:read", handle: notMocked },
    { method: "PUT", path: "admin/oauth/publishers/:userId", permission: "publishers:review", handle: notMocked },
  ],
});
