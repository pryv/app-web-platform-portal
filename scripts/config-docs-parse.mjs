/**
 * Descriptions of configuration keys from a YAML file's comments, by dotted
 * key path: the comment lines right above a key (a blank line ends a comment
 * block) and a comment after its value, with the lines that go on under it (a
 * `#` at about the same column). Section banners (`# === Title ===`)
 * read as their title. Keys inside list items and block scalars are skipped.
 *
 * @param {string} yaml
 * @returns {Record<string, string>}
 */
export function parseConfigDocs(yaml) {
  /** @type {Record<string, string>} */
  const docs = {};
  /** @type {Array<{ indent: number; key: string | null }>} */
  const stack = [];
  /** @type {string[]} */
  let pending = [];
  // The key whose comment after its value the next comment lines may go on.
  /** @type {{ path: string; indent: number; column: number } | null} */
  let trailing = null;
  // A block scalar (`key: |`): its lines are more indented than this.
  let blockIndent = -1;
  for (const raw of yaml.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    const indent = line.length - line.trimStart().length;
    if (blockIndent >= 0) {
      if (line.trim() === "" || indent > blockIndent) continue;
      blockIndent = -1;
    }
    const body = line.trim();
    if (body === "") {
      pending = [];
      trailing = null;
      continue;
    }
    if (body.startsWith("#")) {
      const text = body.replace(/^#+\s?/, "").replace(/^=+\s*(.*?)\s*=+$/, "$1").trim();
      if (trailing !== null && indent >= trailing.column - 4 && indent > trailing.indent + 2) {
        if (text !== "") docs[trailing.path] += " " + text;
        continue;
      }
      trailing = null;
      if (text !== "") pending.push(text);
      continue;
    }
    trailing = null;
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
    if (body.startsWith("-")) {
      // A list item: what it holds is not a configuration key of its own.
      stack.push({ indent, key: null });
      pending = [];
      continue;
    }
    const m = /^("[^"]+"|'[^']+'|[^\s:#][^:#]*?):(?:\s+(.*))?$/.exec(body);
    if (m == null) {
      pending = [];
      continue;
    }
    const key = m[1].replace(/^["']|["']$/g, "");
    const rest = m[2] ?? "";
    stack.push({ indent, key });
    const path = stack.map((s) => s.key);
    const inline = inlineComment(rest);
    if (/^[|>][+-]?\d*$/.test(stripComment(rest).trim())) blockIndent = indent;
    const text = [...pending, ...(inline !== "" ? [inline] : [])].join(" ");
    pending = [];
    if (path.includes(null) || text === "") continue;
    docs[path.join(".")] = text;
    const at = commentAt(rest);
    if (at >= 0) trailing = { path: path.join("."), indent, column: line.length - rest.length + at };
  }
  return docs;
}

/** The value part of a line, without a trailing ` # comment` (outside quotes). */
function stripComment(rest) {
  const at = commentAt(rest);
  return at < 0 ? rest : rest.slice(0, at);
}

function inlineComment(rest) {
  const at = commentAt(rest);
  return at < 0 ? "" : rest.slice(at).replace(/^\s*#+\s?/, "").trim();
}

function commentAt(rest) {
  let quote = "";
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (quote !== "") {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(rest[i - 1]))) return i;
  }
  return -1;
}
