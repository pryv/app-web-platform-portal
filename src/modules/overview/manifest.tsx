import { defineModule } from "../../contract";
import en from "./locales/en.json";
import Overview from "./Overview";

/** Admin space: the platform's cores and their state. */
const overview = defineModule({
  id: "overview",
  space: "admin",
  nav: [{ label: "overview:nav", path: "overview", order: 0 }],
  routes: [{ path: "overview", element: <Overview /> }],
  requires: { capabilities: ["cores"], permissions: ["cores:read"] },
  locales: { en },
});
export default overview;
