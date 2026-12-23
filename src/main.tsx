import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import { registerModuleLocales } from "./i18n";
import { MODULES } from "./modules";
import { createPortalApi } from "./shell/api";
import App from "./shell/App";
import { detectBasePath, pinIconLinks, routerBasename } from "./shell/basePath";
import { applyTheme, loadLocalSettings } from "./shell/localSettings";
import { resolvePlatform, servedUnder } from "./shell/platform";
import { assertValidModules } from "./shell/registry";
import { ShellProvider } from "./shell/ShellProvider";

assertValidModules(MODULES);
registerModuleLocales(MODULES);

const basePath = detectBasePath();
pinIconLinks();

void (async () => {
  const local = await loadLocalSettings(basePath);
  applyTheme(local.theme);
  const platform = resolvePlatform(window.location, basePath, local.apiRoot);
  const { api, systemRoot } = await createPortalApi(platform, window.location.origin);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter basename={routerBasename(basePath)}>
        <ShellProvider
          api={api}
          apiRoot={platform.apiRoot}
          systemRoot={systemRoot}
          local={local}
          modules={MODULES}
          servedUnder={servedUnder(platform.apiRoot, window.location.origin, basePath)}
        >
          <App modules={MODULES} />
        </ShellProvider>
      </BrowserRouter>
    </StrictMode>,
  );
})();
