/**
 * Join uniwind class names conditionally. uniwind compiles styles at build
 * time, so a plain filter/join is all a "cn" needs here — no tailwind-merge.
 */
export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ')
}
