/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** `mock` swaps the HTTP API for the in-memory mock (development only). */
  readonly VITE_PORTAL_API?: string;
}
