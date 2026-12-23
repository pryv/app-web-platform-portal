import { defineModule } from "../../contract";
import en from "./locales/en.json";
import XExample from "./XExample";

/**
 * Developer space: the example module of the README ("Add a module"). It has
 * no navigation entry: the page is the template for implementers, reachable
 * at `developer/x-example`, not offered to the developers of a platform. A
 * real module declares `nav: [{ label: "<id>:nav", path: "<path>" }]`.
 */
const xExample = defineModule({
  id: "x-example",
  space: "developer",
  routes: [{ path: "x-example", element: <XExample /> }],
  requires: {},
  locales: { en },
});
export default xExample;
