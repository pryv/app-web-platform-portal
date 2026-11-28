import { useTranslation } from "react-i18next";
import { ModulePlaceholder } from "../../contract";

/** Placeholder until the module is written: every route of the module renders it. */
export default function CliOnlyPage() {
  const { t } = useTranslation("cli-only");
  return <ModulePlaceholder title={t("title")} />;
}
