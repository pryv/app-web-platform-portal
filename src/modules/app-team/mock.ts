import { defineMock } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests): the developer API
 * is called with `api.account()` on the developer's own account; add its
 * routes under `account` once that API's contract is fixed.
 */
export default defineMock({ account: [] });
