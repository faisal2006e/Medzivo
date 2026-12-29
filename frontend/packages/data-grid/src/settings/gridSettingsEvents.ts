/**
 * Shared event constants for the in-grid settings lifecycle.
 *
 * When a user resets their column preferences via the in-grid "Reset to
 * Default" button, the grid fires this CustomEvent. useGridSettings,
 * useColumnAccessFilter and the grid itself listen for it and re-fetch the
 * column access (one shared request — the event is the request token), so the
 * UI snaps from "user overrides" back to the default grid settings
 * automatically — no per-page wiring required.
 *
 * Also fired when the visibility-change refresh (Req 5) detects a server-side
 * version bump, so the same listener handles both paths uniformly.
 */

export const GRID_SETTINGS_RESET_EVENT = "grid-settings:reset" as const;

export interface GridSettingsResetDetail {
  /** The grid that was reset (or had its version bump) — matches the gridId prop on ServerGrid. */
  gridId: string;
  /** What triggered the event — useful for debugging / telemetry. */
  reason: "user-reset" | "version-bump";
}
