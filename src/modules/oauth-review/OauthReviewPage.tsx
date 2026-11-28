import { useTranslation } from "react-i18next";
import { ModulePlaceholder } from "../../contract";

/** Placeholder of the submission page (a developer's draft and its diff), written with the developer space. */
export default function OauthReviewPage() {
  const { t } = useTranslation("oauth-review");
  return <ModulePlaceholder title={t("submission.title")} />;
}
