import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { CoreRef } from "./types";
import { CoreSection } from "./ui";
import type { FanOutResult } from "./useFanOut";

/** One `CoreSection` per `useFanOut` result: the content for a core that answered, a message for the others. */
export function FanOut<T>(props: { results: FanOutResult<T>[]; children: (data: T, core: CoreRef) => ReactNode }) {
  const { t } = useTranslation();
  return (
    <>
      {props.results.map((r) => (
        <CoreSection key={r.core.id} core={r.core}>
          {r.status === "loading" && <p role="status">{t("common.loading")}</p>}
          {r.status === "ok" && props.children(r.data, r.core)}
          {r.status === "not-here" && <p className="text-muted">{t("fanOut.notHere")}</p>}
          {r.status === "unavailable" && <p className="text-muted">{t("fanOut.unavailable")}</p>}
          {r.status === "error" && (
            <p role="alert" className="text-danger">
              {t("fanOut.error", { message: r.error.message })}
            </p>
          )}
        </CoreSection>
      ))}
    </>
  );
}
