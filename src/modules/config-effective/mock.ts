import { ApiError } from "../../contract/errors";
import { defineMock, type MockCall } from "../../contract/mock";
import type { ConfigMeta, KeyEntry } from "./api";

/**
 * Mock route of the effective configuration (`npm run dev:mock`, tests): the
 * two cores of the mock platform share their platform keys; any other core
 * (added by a test) differs.
 */

const SHARED = "a1".repeat(32);

function meta(call: MockCall): ConfigMeta {
  const id = call.core?.id ?? "";
  const shared = id === "core-a" || id === "core-b";
  return {
    format: "pryv-effective-config/1",
    coreId: id,
    apiVersion: "2.0.0-mock",
    snapshotAt: "2026-11-28T10:00:00.000Z",
    digestAlgorithm: "sha256",
    digests: { full: id.padEnd(64, "0"), platform: shared ? SHARED : "f0".repeat(32) },
    secretFingerprints: false,
    sourceFiles: { "override-file": "/app/conf/override-config.yml" },
    unknownTopLevelKeys: [],
  };
}

function keys(call: MockCall): Record<string, KeyEntry> {
  return {
    "core.id": { value: call.core?.id, source: "override-file", scope: "core" },
    "http.port": { value: 3000, source: "default-file", scope: "core" },
    "service.name": { value: "Mock platform", source: "platform-db", scope: "platform" },
    "auth.adminAccessKey": { redacted: true, class: "secret", set: true, type: "string", source: "override-file", scope: "platform" },
    "services.email.smtp.auth.pass": { redacted: true, class: "secret", set: false, type: "null", source: "default-file", scope: "platform" },
  };
}

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/config/effective",
      permission: "configEffective:read",
      handle: (call) => {
        const digest = call.query.get("digest");
        if (digest != null && digest !== "true" && digest !== "false") throw new ApiError(400, "invalid-parameters-format", "`digest` must be `true` or `false`.");
        return digest === "true" ? { configMeta: meta(call) } : { configMeta: meta(call), keys: keys(call) };
      },
    },
  ],
});
