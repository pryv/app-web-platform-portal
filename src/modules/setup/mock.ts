import { defineMock } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). The shell's mock
 * answers `setup/checks`, `setup/first-admin` and `setup/finish` itself
 * (they change the mock platform's state); add other setup routes here.
 */
export default defineMock({ setup: [] });
