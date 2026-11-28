import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the external id namespaces (`npm run dev:mock`, tests), with
 * the server's shapes: `{ namespaces: [{ namespace, createdAt (Unix s),
 * label, defaultMode }] }`, `PUT { label?, defaultMode? }` answers
 * `{ namespace }` (201 when created), `DELETE` answers 409 while ids are
 * linked unless `?force=true`. The salt is never answered.
 */

export interface ExtIdNsMockState {
  namespaces: Array<{ namespace: string; createdAt: number; label: string; defaultMode: "hint" | "forced"; linked: number }>;
}

const NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function seedExtIdNs(): ExtIdNsMockState {
  return {
    namespaces: [
      { namespace: "national-id", createdAt: 1_700_000_000, label: "National id", defaultMode: "forced", linked: 3 },
      { namespace: "clinic-a", createdAt: 1_710_000_000, label: "Clinic A patient number", defaultMode: "hint", linked: 0 },
    ],
  };
}

function stateOf(call: MockCall): ExtIdNsMockState {
  const s = call.state as Partial<ExtIdNsMockState>;
  if (s.namespaces == null) Object.assign(s, seedExtIdNs());
  return s as ExtIdNsMockState;
}

const view = ({ namespace, createdAt, label, defaultMode }: ExtIdNsMockState["namespaces"][number]) => ({ namespace, createdAt, label, defaultMode });

export default defineMock({
  admin: [
    { method: "GET", path: "admin/ext-id-ns", permission: "extId:read", handle: (call) => ({ namespaces: stateOf(call).namespaces.map(view) }) },
    {
      method: "GET",
      path: "admin/ext-id-ns/:namespace",
      permission: "extId:read",
      handle(call) {
        const found = stateOf(call).namespaces.find((n) => n.namespace === call.params.namespace);
        if (found == null) throw new ApiError(404, "unknown-resource", `Unknown external-id namespace "${call.params.namespace}"`);
        return { namespace: view(found) };
      },
    },
    {
      method: "PUT",
      path: "admin/ext-id-ns/:namespace",
      permission: "extId:write",
      handle(call) {
        const s = stateOf(call);
        const name = call.params.namespace;
        const body = (call.body ?? {}) as { label?: unknown; defaultMode?: unknown };
        if (!NAME.test(name)) throw new ApiError(400, "invalid-parameters-format", "The namespace name must match ^[a-z0-9][a-z0-9-]{1,62}$.");
        if (body.label != null && (typeof body.label !== "string" || body.label.trim() === "" || body.label.length > 80)) {
          throw new ApiError(400, "invalid-parameters-format", "The label must be 1 to 80 characters.", { param: "label" });
        }
        if (body.defaultMode != null && body.defaultMode !== "hint" && body.defaultMode !== "forced") {
          throw new ApiError(400, "invalid-parameters-format", 'The default mode must be "hint" or "forced".', { param: "defaultMode" });
        }
        let row = s.namespaces.find((n) => n.namespace === name);
        if (row == null) {
          row = { namespace: name, createdAt: Math.floor(Date.now() / 1000), label: (body.label as string) ?? name, defaultMode: (body.defaultMode as "hint" | "forced") ?? "hint", linked: 0 };
          s.namespaces.push(row);
        } else {
          if (body.label != null) row.label = body.label as string;
          if (body.defaultMode != null) row.defaultMode = body.defaultMode as "hint" | "forced";
        }
        return { namespace: view(row) };
      },
    },
    {
      method: "DELETE",
      path: "admin/ext-id-ns/:namespace",
      permission: "extId:write",
      handle(call) {
        const s = stateOf(call);
        const row = s.namespaces.find((n) => n.namespace === call.params.namespace);
        if (row == null) throw new ApiError(404, "unknown-resource", `Unknown external-id namespace "${call.params.namespace}"`);
        if (row.linked > 0 && call.query.get("force") !== "true") {
          throw new ApiError(409, "external-id-namespace-in-use", `Namespace "${row.namespace}" still has linked ids; delete it with force=true to remove the namespace anyway.`, { namespace: row.namespace });
        }
        s.namespaces = s.namespaces.filter((n) => n !== row);
        return null;
      },
    },
  ],
  seed: () => seedExtIdNs() as unknown as Record<string, unknown>,
});
