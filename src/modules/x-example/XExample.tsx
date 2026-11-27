import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePortal } from "../../contract";

/**
 * A minimal module, to copy when writing your own: it reads the shell's
 * context and calls the signed-in account's API through the shell's client
 * (`GET <apiEndpoint>access-info`). It never sees a token.
 */
export default function XExample() {
  const { t } = useTranslation("x-example");
  const { api, username } = usePortal();
  const [access, setAccess] = useState<{ name?: string; type?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .account<{ name?: string; type?: string }>("access-info")
      .then((info) => live && setAccess(info))
      .catch((err: unknown) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
  }, [api]);

  return (
    <section>
      <h1 className="mb-1 text-2xl font-medium">{t("title")}</h1>
      <p className="mb-4 text-muted">{t("intro", { username: username ?? "" })}</p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {access && <p data-testid="x-example-access">{t("access", { name: access.name ?? "", type: access.type ?? "" })}</p>}
    </section>
  );
}
