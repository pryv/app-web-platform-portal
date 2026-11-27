import { defineModule } from "../../contract";
import en from "./locales/en.json";
import XExample from "./XExample";

/** Developer space: the example module of the README ("Add a module"). */
const xExample = defineModule({
  id: "x-example",
  space: "developer",
  nav: [{ label: "x-example:nav", path: "x-example" }],
  routes: [{ path: "x-example", element: <XExample /> }],
  requires: {},
  locales: { en },
});
export default xExample;
