import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { isUnreachable } from "./errors";
import { useWhyNotHere } from "./release";
import type { CoreRef } from "./types";
import { Button, CoreSection } from "./ui";
import type { FanOutResult } from "./useFanOut";

/**
 * One `CoreSection` per `useFanOut` result: the content for a core that
 * answered, a message for the others. A core that could not be reached is
 * said so (not "refused"); with `onRetry` (`useFanOut`'s `reload`) a failed
 * core offers "Try again".
 */
export function FanOut<T>(props: { results: FanOutResult<T>[]; children: (data: T, core: CoreRef) => ReactNode; onRetry?: () => void }) {
  const { t } = useTranslation();
  const why = useWhyNotHere();
  return (
    <>
      {props.results.map((r) => (
        <CoreSection key={r.core.id} core={r.core}>
          {r.status === "loading" && <p role="status">{t("common.loading")}</p>}
          {r.status === "ok" && props.children(r.data, r.core)}
          {r.status === "not-here" && <p className="text-muted">{t("fanOut.notHere", { why: why(r.core) })}</p>}
          {r.status === "unavailable" && <p className="text-muted">{t("fanOut.unavailable")}</p>}
          {r.status === "error" && (
            <>
              <p role="alert" className="text-danger">
                {isUnreachable(r.error) ? t("fanOut.unreachable", { core: r.core.id, message: r.error.message }) : t("fanOut.error", { message: r.error.message })}
              </p>
              {props.onRetry != null && (
                <Button variant="secondary" className="mt-2" onClick={props.onRetry}>
                  {t("error.retry")}
                </Button>
              )}
            </>
          )}
        </CoreSection>
      ))}
    </>
  );
}
