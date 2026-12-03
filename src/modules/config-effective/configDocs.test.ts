import { describe, expect, it } from "vitest";
import { parseConfigDocs } from "../../../scripts/config-docs-parse.mjs";
import { groupsOf, treeRows, type TreeRow } from "./api";

const YAML = `# === PER-CORE: network bind ===
http:
  # The port the core listens on.
  port: 3000
  ip: 0.0.0.0 # The address it binds.

# A note far from any key.

logs:
  # Daily files, kept \`days\` days.
  rotation:
    days: 14
  text: |
    # not a comment: block text
    inner: not a key
custom:
  systemStreams:
    account:
    # The email field.
    - id: email
      # Inside a list item.
      isShown: true
  quoted: "a # b" # After a quoted hash.
`;

describe("[CDOC] configuration key descriptions", () => {
  it("[CDOC1] comment lines above a key and an inline comment describe it; banners read as their title", () => {
    const docs = parseConfigDocs(YAML);
    expect(docs).toEqual({
      http: "PER-CORE: network bind",
      "http.port": "The port the core listens on.",
      "http.ip": "The address it binds.",
      "logs.rotation": "Daily files, kept `days` days.",
      "custom.quoted": "After a quoted hash.",
    });
  });

  it("[CDOC3] the lines that go on under a comment after a value describe that key, not the next one", () => {
    const docs = parseConfigDocs(`engine:
  waitMs: 3000                # how long a read waits,
                              # 0 = one attempt
  freshness: 1000             # how old a copy may be
  # A comment above the next key.
  level: info                 # the level
  password: ''               # SECRET, the same on every core
                              # (one character off)
`);
    expect(docs).toEqual({
      "engine.waitMs": "how long a read waits, 0 = one attempt",
      "engine.freshness": "how old a copy may be",
      "engine.level": "A comment above the next key. the level",
      "engine.password": "SECRET, the same on every core (one character off)",
    });
  });

  it("[CDOC2] the key tree: groups in name order with their key counts, lines below a group only when it is open", () => {
    const keys = ["logs.file.path", "logs.file.rotation.days", "http.port", "logs.console.level", "auth.adminAccessKey"];
    const line = (r: TreeRow) => `${"  ".repeat(r.depth)}${r.name}${r.count > 0 ? ` (${r.count})` : ""}`;
    expect(treeRows(keys, () => false).map(line)).toEqual(["auth (1)", "http (1)", "logs (3)"]);
    expect(treeRows(keys, (p) => ["logs", "logs.file"].includes(p)).map(line)).toEqual([
      "auth (1)",
      "http (1)",
      "logs (3)",
      "  console (1)",
      "  file (2)",
      "    path",
      "    rotation (1)",
    ]);
    expect(groupsOf(keys).sort()).toEqual(["auth", "http", "logs", "logs.console", "logs.file", "logs.file.rotation"]);
  });
});
