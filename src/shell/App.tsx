import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Route, Routes } from "react-router-dom";
import type { PortalModule } from "../contract";
import { fullPath } from "./registry";
import { useShell } from "./shellContext";
import AfterSetupPage from "./ui/AfterSetup";
import ClaimPage from "./ui/Claim";
import Layout from "./ui/Layout";
import MyRolesPage from "./ui/MyRoles";
import { Card, Loading, NotFound } from "./ui/parts";
import { ModuleRoute, SetupFrame, SpaceHome } from "./ui/routes";

/** The router: the shell's pages, then every route of every module of the build. */
export default function App(props: { modules: readonly PortalModule[] }) {
  const shell = useShell();
  const { t } = useTranslation();
  const builtIn = shell.systemRoot == null ? null : `${shell.systemRoot}system/setup/`;

  if (shell.boot.status === "loading") return <Centered><Loading /></Centered>;
  if (shell.boot.status === "unreachable" || shell.boot.status === "unsupported") {
    const unsupported = shell.boot.status === "unsupported";
    return (
      <Centered>
        <Card title={t(unsupported ? "boot.unsupportedTitle" : "boot.unreachableTitle")} tone="danger">
          <p className="mb-2">
            {unsupported
              ? t("boot.unsupportedBody", { contract: (shell.boot as { contract: number }).contract })
              : t("boot.unreachableBody")}
          </p>
          {builtIn == null ? (
            <p className="text-muted">{t("boot.noCore")}</p>
          ) : (
            <p className="text-muted">
              {t("boot.builtInSetup")}{" "}
              <a href={builtIn} className="text-primary underline">
                {builtIn}
              </a>
            </p>
          )}
        </Card>
      </Centered>
    );
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<SpaceHome space="admin" />} />
        <Route path="setup" element={<SetupFrame />} />
        <Route path="claim" element={<ClaimPage />} />
        <Route path="my-roles" element={<MyRolesPage />} />
        <Route path="after-setup" element={<AfterSetupPage />} />
        <Route path="developer" element={<SpaceHome space="developer" />} />
        {props.modules.flatMap((m) =>
          m.routes.map((r) => (
            <Route key={`${m.id}:${r.path}`} path={fullPath(m, r.path)} element={<ModuleRoute module={m} route={r} />} />
          )),
        )}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

function Centered(props: { children: ReactNode }) {
  return <div className="mx-auto max-w-xl px-4 py-16">{props.children}</div>;
}
