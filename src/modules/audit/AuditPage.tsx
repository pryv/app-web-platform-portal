import { useTranslation } from "react-i18next";
import { ModulePlaceholder } from "../../contract";

/** Placeholder until the module is written: every route of the module renders it. */
export default function AuditPage() {
  const { t } = useTranslation("audit");
  return <ModulePlaceholder title={t("title")} />;
}
