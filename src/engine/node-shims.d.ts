// Minimal ambient declarations for the Node builtins used by the server-only import worker
// (stk-import.ts). The Hub's tsconfig targets the browser and has no @types/node, so these keep
// `tsc --noEmit` clean without pulling node types into the whole app. Runtime resolution is Node's.
declare module "node:os" {
  export function tmpdir(): string;
}
declare module "node:fs" {
  export function writeFileSync(path: string, data: unknown): void;
  export function unlinkSync(path: string): void;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
}
