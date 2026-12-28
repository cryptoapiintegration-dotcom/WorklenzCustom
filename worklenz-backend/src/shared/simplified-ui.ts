/**
 * Instance-level UI simplification flag.
 *
 * Strict opt-in: only the literal string "true" enables it. Any other value
 * (unset, empty, "TRUE", "1", "yes", ...) keeps the full UI. The flag affects
 * the UI only; backend APIs stay fully functional.
 */
export function isSimplifiedUiEnabled(): boolean {
  return process.env.WORKLENZ_SIMPLIFIED_UI === "true";
}
