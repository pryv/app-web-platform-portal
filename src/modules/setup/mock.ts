import { defineMock } from "../../contract/mock";

/**
 * Mock routes of this module (`npm run dev:mock`, tests). The setup steps call
 * `setup/checks`, `setup/first-admin` and `setup/finish`, which the shell's
 * mock answers itself (they change the mock platform's state): nothing to add.
 */
export default defineMock({ setup: [] });
