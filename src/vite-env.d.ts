/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly PQ_PUBLIC_LOCAL?: string;
  /** Name in the public page header (/p). */
  readonly PQ_PUBLIC_DISPLAY_NAME?: string;
}
