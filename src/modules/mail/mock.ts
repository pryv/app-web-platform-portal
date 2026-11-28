import { ApiError } from "../../contract";
import { defineMock, type MockCall } from "../../contract/mock";

/**
 * Mock routes of the mail templates (`npm run dev:mock`, tests), with the
 * server's shapes: the list answers `{ templates: [{ type, lang, part,
 * length }] }` (the templates stored in the platform store), a template reads
 * as its Pug text, a write takes `{ pug }` and answers 204, the test mail
 * answers `{ sent }`.
 */

export interface MailMockState {
  templates: Array<{ type: string; lang: string; part: string; pug: string }>;
  sent: Array<{ type: string; lang: string; recipient: unknown }>;
}

const SEGMENT = /^[a-z0-9-]+$/;

export function seedMail(): MailMockState {
  return {
    templates: [
      { type: "welcome-email", lang: "en", part: "subject", pug: "| Welcome to the platform, #{USERNAME}" },
      { type: "welcome-email", lang: "en", part: "html", pug: "p Hello #{USERNAME}, your account is ready." },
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

export default defineMock({
  admin: [
    {
      method: "GET",
      path: "admin/mail/templates",
      permission: "mail:read",
      handle: (call) => ({ templates: stateOf(call).templates.map(({ type, lang, part, pug }) => ({ type, lang, part, length: pug.length })) }),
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
        const pug = (call.body as { pug?: unknown } | null)?.pug;
        if (typeof pug !== "string") throw new ApiError(400, "invalid-request-structure", "body must be { pug: string }");
        // The core refuses code in a template (a small part of its allow-list).
        if (/^\s*(-|script\b|include\b)|!\{|!=/m.test(pug)) {
          throw new ApiError(400, "invalid-parameters-format", "mail template is not allowed", { problems: ["line 1: code is not allowed in a mail template"] });
        }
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
