/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Which data source to use: "mock" (default) or "dataverse". */
  readonly VITE_DATA?: string;
}

// The real fflate, behind src/vendor/fflate-sync.ts (see vite.config.ts).
declare module "fflate-real" {
  export * from "fflate";
}

// pdf.js worker engine, imported on the MAIN THREAD (no Web Worker) so third-party report PDFs can
// be read in the Power Apps player (see src/data/thirdparty-parse.ts). It ships no type declaration.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
