/* Minimal Node typings for the smoke suite, which reads style.css from
   disk to assert the mobile interaction rules. The project ships no
   @types/node; these declarations cover exactly what the tests use. */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: string, options: { withFileTypes: true }): Array<{ name: string; isDirectory(): boolean }>
}
declare module 'node:path' {
  export function join(...parts: string[]): string
}
declare const process: { cwd(): string }
