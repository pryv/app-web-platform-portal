import { defineMock } from "../../contract/mock";

/**
 * This module calls the account routes mocked by `my-apps/mock.ts` (the
 * developer API, the events, streams and accesses of the account): one mock
 * for every developer module, so they share its state.
 */
export default defineMock({ account: [] });
