import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the mail templates (`npm run dev:mock`, tests), with the
 * server's shapes: the list answers `{ templates: [{ type, lang, part,
 * length, sensitive, secretLocals, inUse, problems, warnings }] }` (the
 * templates stored in the platform store), a template reads as its Pug text,
 * a write takes `{ pug, validateOnly? }` and answers 204 (a dry run answers
 * `{ valid, problems, warnings, sensitive, secretLocals, hosts, stepUp }`),
 * the test mail answers `{ sent }`.
 *
 * As the core: a template of a type that carries a one-time secret (by its
 * shipped name, or a stored row of the type, or the written source naming a
 * secret variable) is written or removed with `config:security` and a recent
 * second factor (a dry run asks no second factor); that refusal comes before
 * the template's own problems.
 */

export interface MailMockState {
  templates: Array<{ type: string; lang: string; part: string; pug: string }>;
  sent: Array<{ type: string; lang: string; recipient: unknown }>;
}

const SEGMENT = /^[a-z0-9-]+$/;
/** The types the core gives a one-time secret, under their shipped names. */
const SECRET_TYPES = new Set(["reset-password", "verify-email", "welcome-email", "email-challenge", "account-transfer-named", "account-transfer-claim"]);
/** A secret variable named by a template (the core's suffixes). */
const SECRET_LOCAL = /\b([A-Z][A-Z0-9_]*_(TOKEN|LINK|SECRET|KEY))\b/g;
/** The core refuses code in a template (a small part of its allow-list). */
const CODE = /^\s*(-|script\b|include\b)|!\{|!=/m;

export function seedMail(): MailMockState {
  return {
    templates: [
      { type: "welcome-email", lang: "en", part: "subject", pug: "| Welcome to the platform, #{USERNAME}" },
      { type: "welcome-email", lang: "en", part: "html", pug: "p Hello #{USERNAME}, your account is ready." },
      { type: "mfa-change", lang: "en", part: "subject", pug: "| Your second factor changed" },
    ],
    sent: [],
  };
}

function stateOf(call: MockCall): MailMockState {
  const s = call.state as Partial<MailMockState>;
  if (s.templates == null) Object.assign(s, seedMail());
  return s as MailMockState;
}

function segments(call: MockCall): { type: string; lang: string; part: string } {
  const { type, lang, part } = call.params;
  const bad = ["type", "lang", "part"].filter((k) => !SEGMENT.test(call.params[k]));
  if (bad.length > 0) {
    throw new ApiError(400, "invalid-parameters-format", "mail template is not allowed", {
      problems: bad.map((k) => `${k} ${JSON.stringify(call.params[k])} is invalid: use lowercase letters, digits and '-'`),
    });
  }
  return { type, lang, part };
}

function check(pug: string): { problems: string[]; secretLocals: string[] } {
  return {
    problems: CODE.test(pug) ? ["line 1: code is not allowed in a mail template"] : [],
    secretLocals: [...new Set([...pug.matchAll(SECRET_LOCAL)].map((m) => m[1]))],
  };
}

/** Whether the type's templates carry a secret: by its name, or by a stored row of it that names one. */
function secretType(s: MailMockState, type: string): boolean {
  return SECRET_TYPES.has(type) || s.templates.some((r) => r.type === type && check(r.pug).secretLocals.length > 0);
}

function ownerRefusal(call: MockCall, stepUp: boolean): void {
  if (!call.permissions.includes("config:security")) {
    throw new ApiError(403, "forbidden", 'Writing a mail template that carries a one-time secret also needs the permission "config:security" from a role granted at scope platform.', {
      permission: "config:security",
    });
  }
  if (stepUp && !call.stepUpFresh) throw new ApiError(403, "forbidden", "This act needs a recent second factor.", { stepUp: true });
}

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/mail/templates",
      permission: "mail:read",
      handle(call) {
        const s = stateOf(call);
        return {
          templates: s.templates.map(({ type, lang, part, pug }) => {
            const c = check(pug);
            return {
              type,
              lang,
              part,
              length: pug.length,
              sensitive: secretType(s, type),
              secretLocals: c.secretLocals,
              inUse: c.problems.length === 0,
              problems: c.problems,
              warnings: [],
            };
          }),
        };
      },
    },
    {
      method: "GET",
      path: "admin/mail/templates/:type/:lang/:part",
      permission: "mail:read",
      handle(call) {
        const { type, lang, part } = call.params;
        const found = stateOf(call).templates.find((x) => x.type === type && x.lang === lang && x.part === part);
        if (found == null) throw new ApiError(404, "unknown-resource", `Unknown mail template "${type}/${lang}/${part}"`);
        return found.pug;
      },
    },
    {
      method: "PUT",
      path: "admin/mail/templates/:type/:lang/:part",
      permission: "mail:write",
      handle(call) {
        const s = stateOf(call);
        const { type, lang, part } = segments(call);
        const body = (call.body ?? {}) as { pug?: unknown; validateOnly?: unknown };
        if (typeof body.pug !== "string") throw new ApiError(400, "invalid-request-structure", "body must be { pug: string }");
        const pug = body.pug;
        const dryRun = body.validateOnly !== undefined && body.validateOnly !== false;
        if (dryRun && body.validateOnly !== true) throw new ApiError(400, "invalid-request-structure", "`validateOnly` must be true or false");
        const c = check(pug);
        const sensitive = c.secretLocals.length > 0 || secretType(s, type);
        if (sensitive) ownerRefusal(call, !dryRun);
        if (dryRun) return { valid: c.problems.length === 0, problems: c.problems, warnings: [], sensitive, secretLocals: c.secretLocals, hosts: [], stepUp: sensitive };
        if (c.problems.length > 0) throw new ApiError(400, "invalid-parameters-format", "mail template is not allowed", { problems: c.problems });
        s.templates = s.templates.filter((x) => !(x.type === type && x.lang === lang && x.part === part));
        s.templates.push({ type, lang, part, pug });
        return null;
      },
    },
    {
      method: "DELETE",
      path: "admin/mail/templates/:type/:lang/:part",
      permission: "mail:write",
      handle(call) {
        const s = stateOf(call);
        const { type, lang, part } = call.params;
        if (secretType(s, type)) ownerRefusal(call, true);
        s.templates = s.templates.filter((x) => !(x.type === type && x.lang === lang && x.part === part));
        return null;
      },
    },
    {
      method: "POST",
      path: "admin/mail/send-test",
      permission: "mail:write",
      handle(call) {
        const body = (call.body ?? {}) as { type?: string; lang?: string; recipient?: unknown };
        if (!body.type || !body.lang || !body.recipient) throw new ApiError(400, "invalid-request-structure", "body must be { type, lang, recipient }");
        stateOf(call).sent.push({ type: body.type, lang: body.lang, recipient: body.recipient });
        return { sent: true };
      },
    },
  ],
  seed: () => seedMail() as unknown as Record<string, unknown>,
});
