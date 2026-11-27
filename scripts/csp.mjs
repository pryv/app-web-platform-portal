// The Content-Security-Policy a core adds on the portal site, and what it
// lets the build do. The build check (check-build.mjs) derives its rules from
// this string, so the build needs nothing the core does not grant.
//
// Copied from open-pryv.io `components/business/src/admin/portalDefaults.ts`,
// `portalSiteCsp()`, DNS topology (dnsLess drops the `https://*.<domain>`
// source). Keep it identical: when the core changes it, change it here and
// in README "Serving".

/** `portalSiteCsp({ dnsLess: false, dnsDomain })` of the core. */
export function corePortalCsp(dnsDomain = "<dns.domain>") {
  return `default-src 'self'; connect-src 'self' https://*.${dnsDomain}; object-src 'none'; base-uri 'self'; form-action 'self'`;
}

/** The directives of a policy: name -> source list (lower-cased names, sources as written). */
export function parseCsp(policy) {
  const out = new Map();
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), sources);
  }
  return out;
}

/** The sources a fetch directive allows, with the `default-src` fallback. */
export function sourcesFor(policy, directive) {
  const parsed = typeof policy === "string" ? parseCsp(policy) : policy;
  return parsed.get(directive) ?? parsed.get("default-src") ?? [];
}

/**
 * What the build may contain under `policy`. Assets from another host are
 * refused whatever the policy: the build ships everything it uses.
 */
export function allowances(policy) {
  const parsed = parseCsp(policy);
  const has = (directive, source) => sourcesFor(parsed, directive).includes(source);
  return {
    inlineScript: has("script-src", "'unsafe-inline'"),
    inlineStyle: has("style-src", "'unsafe-inline'"),
    dataImages: has("img-src", "data:"),
    dataFonts: has("font-src", "data:"),
  };
}
