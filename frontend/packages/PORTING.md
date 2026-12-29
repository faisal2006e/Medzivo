# Porting notes: `@medicore/data-grid`, `@medicore/data-export`, `@medicore/theme`

Ported from NewSchoolSystems (NSS) `packages/data-grid`, `packages/data-export` and
`packages/theme/tokens.css`. NSS is itself a port of BackOffice-Web. Decision D0 confirms
the reuse. This file covers what came across, what was fixed on the way (the must-fix list
in `docs/10-reuse-plan.md` §1), what the host app has to do, and the debt that remains.

Rule of the port: behaviour that is not on the fix list stays as it was. Every fix is
pinned by a regression test named after its ID (`G_xx_…` / `H_x_…`).

Both packages have since been given Medzivo's own look and some behaviour of their own.
**§10 says what changed after the port; where it differs from §1 to §7, §10 is right.**

---

## 1. Host checklist (`apps/web`)

1. **Import the CSS once**, from the Tailwind entry, in this order:
   ```css
   @import "tailwindcss";
   @import "@medicore/theme/tokens.css";
   @import "@medicore/data-grid/styles.css";   /* Grid.css + ServerGrid.css + Theme.css */
   @source "<relative path>/packages/data-grid/src";
   @source "<relative path>/packages/data-export/src";
   ```
   No component imports grid CSS any more (G-13). The `@source` lines make Tailwind generate
   the utility classes used inside the packages: CardGrid, cell renderers, ExportModal,
   ExportNotification. The one CSS import left in a component is third-party:
   `ExportModal.tsx` imports `flatpickr/dist/themes/light.css`, which Vite handles.
2. **Mount the provider per user**: `<GridAdapterProvider adapters={…} key={session.userId}>`.
   The provider owns the session's column-access cache, and remounting it at sign-in or
   sign-out is what clears that cache. There is no localStorage cache any more (G-2).
3. **Implement the adapters** (`packages/data-grid/src/adapters/types.ts`):
   | Slot | What the grid expects |
   |---|---|
   | `http.request(config)` | Resolves to `{ data: <envelope>, status }`. For GET, send `config.params` as the query string. **Forward `config.signal`** to axios/fetch: G-4 aborts superseded requests through it. Stale responses are ignored either way. |
   | `auth.getHeaders()` | Unchanged. |
   | `columnAccess.getMine(gridId)` | GET `/api/grid-column-access/me/{gridId}`. Pass the response through **unchanged**, including `defaultSort`, `maxExportRows`, `maxPageSize`, `exportable` and the per-column `dataType` / `sortable` / `filterable` / `exportable` / `aggregate`. |
   | `columnAccess.saveMine(dto)` | PUT `/me`. The payload carries `sortOrder` (column index), `isPinned`, `width`, `allowedToView`, `aggregateType` (`sum`/`avg`/`min`/`max`/`count`/`null`) and `displayName: null`. |
   | `columnAccess.resetMine(gridId)` | DELETE `/me/{gridId}` ("Reset to default" in the column chooser). |
   | `columnAccess.getMineVersion(gridId)` | GET `/me/{gridId}/version`. Return the `version` string as `response`. |
   | `gridSettings.deleteGridSettings(gridId)` | DELETE `/me/{gridId}` (same endpoint as `resetMine`; used by `useGridSettings().resetToDefaults`). |
   | `gridSettings.deleteAllGridSettings()` | Phase 1 has no endpoint. Returning `{ isSuccess: true }` without a call is fine. |
   | `gridSettings.getGridSettings` / `saveGridSettings` | **No longer called**, because G-11 moved load and save to `columnAccess`. They stay in the type for compatibility; stub them. |
   | `toast.show(message, type)` | `type` is `success` \| `error` \| `warning` \| `info`. Every grid notification goes here (H-4). Without it, the grid falls back to its own small toast. |
   | `i18n.t(key, { defaultValue, ...vars })` | i18next-compatible. If it returns the key or throws, the English fallback is used. Keys are listed in §8. |
   | `exporters` (optional) | Needed only for the grid's built-in export buttons: `exportToPDF` / `exportToCSV` from `@medicore/data-export/formats`. |
4. **Per grid**: give every `ServerGrid` a stable `gridId`. It keys URL state, saved
   settings, the export registry and the column-access response. Wire `useGridSettings`
   the way NSS's `ResourceListPage` does: `columns`, `columnsReady`,
   **`onColumnsChange={settings.updateColumns}`**, `onColumnVisibilityChange`,
   `onColumnWidthChange`, `columnAggregates` and `onAggregateChange`. Without
   `onColumnsChange`, reorders and pins are not saved (G-11).
   `onDataChange` is called with the rows once there is an answer, not before: until then
   a count shown above the list is unknown, not 0. After a failure it is called with no
   rows, and then `onLoadFailed`: the count is unknown again (§10.6).
5. **`<ExportNotificationProvider>`** goes above pages that use the export hooks or modal
   (unchanged from NSS). If the app shows messages of its own in the bottom end corner,
   each carries a `data-toast` attribute and they share one box: the export's messages
   then stand on top of them (§10.7).
6. **Dark mode** is the `dark` class on `<html>`, and nothing else. No dark palette exists
   yet, so leave the class off.
7. **Server expectations** (backend): export requests are
   `export=true&startRow=0&endRow={maxExportRows}`. A grid with no sort sends no
   `sortColumn`. `blank` / `notBlank` filters arrive with `value: ""`. The `columns` CSV
   never names a column the caller may not see.

---

## 2. Source to target map

`@scholaris/*` became `@medicore/*` everywhere; data-export imports `@medicore/data-grid`.

**39 files ported**: tokens.css, 28 of the 29 data-grid source files and all 10 data-export
source files. **1 dropped.** **37 new** (26 in data-grid, 11 in data-export), plus this
file. The three `package.json` files already existed and were not changed.

### theme
| NSS | ERPPOS | Notes |
|---|---|---|
| `packages/theme/tokens.css` | `packages/theme/tokens.css` | Every token name is kept. The header is rewritten for ERPPOS (a till with a scanner and a touch screen, plus the back office). **Added**: `@custom-variant dark (&:where(.dark, .dark *));` and a POS density scale (`--pos-touch-min: 44px`, `--pos-touch-comfortable`, `--pos-row-height`, `--pos-button-height(-lg)`, `--pos-keypad-key`, `--pos-tile-size`, `--pos-tile-gap`, `--pos-gap`, `--pos-radius`, `--pos-font-sm/base/lg/xl/total`), exposed as the Tailwind utilities `*-pos-*` (spacing) and `text-pos-*`. The reduced-motion kill switch and the RTL rules are kept, and school wording is gone. Checked with a real Tailwind 4 compile. |

### data-grid (`src/…`; the path is the same on both sides unless stated)
| File | Status |
|---|---|
| `ServerGrid.tsx` | Ported. G-1, 2, 3, 4, 5, 6, 7, 10, 12 and 13; H-1, 4 and 5. `ServerGridProps` is exported. |
| `index.ts` | Ported. Adds the `ServerGridProps` export and the new pure helpers. |
| `adapters/types.ts` | Ported, with the metadata extensions from §4. |
| `adapters/GridAdapterProvider.tsx` | Ported. Now owns the per-mount column-access store. |
| `adapters/format.ts` | Ported (wording only). |
| `components/Grid.tsx`, `GridHeader.tsx`, `GridBody.tsx`, `FilterDropdown.tsx`, `ColumnChooser.tsx`, `CardGrid.tsx`, `GridFooter.tsx`, `HeaderSearchRow.tsx` | Ported. Icons (G-6), tokens (G-7), valueless filters (G-12), metadata gating and scoping. |
| `components/GridPagination.tsx` | Ported unchanged. |
| `hooks/useGridData.ts` | Ported (H-1 logging). |
| `registry/gridExportRegistry.ts` | Ported unchanged. |
| `renderers/cellRenderers.ts`, `renderers/columns.ts` | Ported. |
| `request/leanColumns.ts` | Ported unchanged (WEB-316). |
| `settings/useGridSettings.ts` | Rewritten on the same API: G-2 and G-11, loads and saves through `columnAccess`. |
| `settings/useColumnAccessFilter.ts` | Rewritten on the same API: G-2, no customer-keyed localStorage cache. |
| `settings/gridSettingsEvents.ts` | Ported (wording). |
| `styles/Grid.css`, `styles/ServerGrid.css`, `styles/index.css` | Ported and scoped (G-7). `index.css` now also pulls in `Theme.css`. |
| `types/grid.ts` | Ported. `dataType` gains `'uuid'`; `exportable?` added. |
| `types/export.ts` | Ported unchanged. |
| `__tests__/leanColumns.test.ts` | Ported unchanged and passing. |
| `types/css.d.ts` | **Dropped**: no component imports CSS (G-13). |

New files: `access/columnAccess.ts`, `access/columnAccessStore.ts`, `access/useColumnAccess.ts`,
`request/buildRequest.ts`, `request/filters.ts`, `request/requestGate.ts`, `request/sort.ts`,
`url/filterParams.ts`, `settings/columnSettings.ts`, `i18n/gridText.ts`, `styles/Theme.css`,
`test/setup.ts`, `test/fakeAdapters.tsx`, ten test files in `__tests__/`, and the package
configs `tsconfig.json`, `vitest.config.ts` and `.oxlintrc.json`.

### data-export (`src/…`)
| File | Status |
|---|---|
| `ExportModal.tsx` | Ported. G-8 (print window through `buildPrintDocument`), `brand-*` changed to `pen-*`, `exportable:false` columns excluded, H-1. |
| `ExportNotification.tsx` | Ported. `brand-*` changed to `pen-*`, H-1. |
| `hooks/useExportHandlers.ts` | Ported. G-8 (print frame), `exportable:false` columns excluded, H-1. |
| `hooks/useExportModal.ts` | Ported unchanged. |
| `formats/csv.ts` | Ported. H-2 (`csvField`, UTF-8 BOM and CRLF kept). |
| `formats/excel.ts` | Ported. G-9 and H-2 (typed string cells). Split into `buildWorksheetData` / `buildWorkbook`. |
| `formats/pdf.ts`, `formats/index.ts`, `index.ts`, `types/css.d.ts` | Ported. The barrel adds the new helpers. |

New files: `hooks/index.ts` (exports `useExportModal` **and** `useExportHandlers`),
`print/escapeHtml.ts`, `print/printDocument.ts`, `formats/csvSafe.ts`, `errors.ts`,
`test/setup.ts`, two test files, and `tsconfig.json`, `vitest.config.ts` and `.oxlintrc.json`.

---

## 3. The fixes

Tests live under `packages/<pkg>/src/__tests__/`.

### G-1: "Export all" asked for a million rows
*Was*: `endRow=1000000`, which the server rejects because pages over 200 rows are refused, so
every export-all failed.
*Now*: one export fetcher (`fetchExportRows`) serves both the WEB-319 registry fetcher and
the grid's own export-all. It sends `export: true`, `startRow: 0` and
`endRow: maxExportRows`. `maxExportRows` comes from the column-access response and
defaults to 50,000 (`resolveMaxExportRows`). The window is applied last, so neither
`additionalParams` nor extras can widen it or drop the flag. When `recordsFiltered`
exceeds the cap, the user gets a `warning` toast: *"Only the first N rows were exported."*
*Files*: `request/buildRequest.ts` and `ServerGrid.tsx`.
*Tests* (`G_01_export.test.tsx`): `G_01_the_export_window_is_the_export_cap_with_the_export_flag`,
`G_01_max_export_rows_comes_from_the_access_response_default_50000`,
`G_01_nothing_can_widen_the_window_or_drop_the_flag`, `G_01_truncation_is_detected_from_recordsFiltered`,
`G_01_export_all_asks_for_maxExportRows_with_export_true_and_warns_when_capped`,
`G_01_without_a_stated_cap_the_export_asks_for_50000_rows_never_1000000`.

### G-2: permission-restricted columns rendered as empty columns
*Now*: a column that the column-access response does not list is removed everywhere: the
table, the column chooser, the menus, the lean `columns` request (including
`requiredFields`), every filter, and the sort. A user-hidden column (listed with
`allowedToView:false`) stays in the chooser, unticked. Synthetic columns (row actions,
`__` placeholders) are never stripped. A legacy `isTenantRestricted:true` item counts as
absent. The logic is applied in three places, all backed by one request per grid through a
provider-owned session store:
- `ServerGrid` strips even columns the host passes in, and holds its first request until
  the response is in, so the first request already carries the right `columns` and sort.
- `useGridSettings` handles the ResourceListPage pattern.
- `useColumnAccessFilter` keeps the same API. Its cache key used to be BackOffice's
  `localStorage.userData.customerId`; it is now the gridId inside the provider's store
  (see host checklist, step 2).

*Files*: `access/*`, `settings/columnSettings.ts`, `settings/useGridSettings.ts`,
`settings/useColumnAccessFilter.ts`, `request/filters.ts`, `adapters/GridAdapterProvider.tsx`
and `ServerGrid.tsx`.
*Tests* (`G_02_columnAccess.test.tsx`): `G_02_columns_absent_from_the_access_response_are_removed`,
`G_02_a_user_hidden_column_is_kept_and_a_synthetic_column_is_never_stripped`,
`G_02_no_response_leaves_the_columns_untouched`, `G_02_a_legacy_isTenantRestricted_item_counts_as_absent`,
`G_02_server_metadata_is_merged_and_false_always_wins`,
`G_02_useColumnAccessFilter_strips_absent_columns_and_caches_per_gridId_only`,
`G_02_consumers_of_one_grid_share_one_access_request`,
`G_02_a_restricted_column_is_not_rendered_requested_or_offered_in_the_chooser`,
`G_02_the_grid_strips_restricted_columns_even_when_the_host_passes_them`,
`G_02_server_filterable_false_removes_the_filter_affordance`,
`G_02_the_grid_waits_for_the_access_response_before_its_first_request`.

### G-3: "Try again" did nothing
*Was*: the dedupe key was recorded when a request started and never cleared when it
failed, so the retry was skipped as a duplicate.
*Now*: `LatestRequestGate.settle(ticket, false)` forgets the key. `handleRetry` also calls
`gate.forget()` and, if the column-access load had failed, reloads it too.
*Files*: `request/requestGate.ts` and `ServerGrid.tsx`.
*Tests* (`G_03_G_04_requests.test.tsx`): `G_03_a_failed_request_forgets_its_key_so_the_same_request_can_go_again`,
`G_03_a_successful_request_is_still_deduplicated`, `G_03_try_again_after_a_failure_really_refetches`,
`G_03_an_error_envelope_is_retried_too`.

### G-4: a change made while a request was in flight was dropped
*Was*: `isFetchingRef` discarded any request that started while another was running.
*Now*: supersede. The newer request aborts the one in flight through its `AbortSignal`
(passed to `adapters.http.request` as `signal`) and goes out at once. A superseded
response is ignored even if it still arrives, and inherits "replace rows" for infinite
scroll. The last user intent always wins. An aborted request also forgets its dedupe key,
because under React StrictMode's dev double-mount the remount's identical first request
was otherwise deduplicated and the grid stayed on its skeleton.
*Files*: `request/requestGate.ts` and `ServerGrid.tsx`.
*Tests*: `G_04_the_in_flight_request_is_aborted_and_the_newer_one_goes_out`,
`G_04_an_identical_request_while_one_is_in_flight_is_not_duplicated`,
`G_04_a_sort_change_made_while_a_request_is_in_flight_is_not_dropped`,
`G_04_an_aborted_request_is_forgotten_so_a_remount_can_send_it_again`,
`G_04_the_grid_loads_under_strict_mode_double_mounting`,
`G_04_a_grid_with_column_access_loads_under_strict_mode_with_one_access_request`.

### G-5: URL filter keys
*Now*: keys are `filter_{gridId}_{field}`. A grid reads, writes and deletes only its own
keys, so "Clear all" on one grid leaves other grids' keys and non-filter parameters alone.
Values are encoded exactly once, by `URLSearchParams`, and read back with one decode. The
URL write happens in an effect, outside the `setFilterConfig` updater, and is skipped when
this grid's keys would not change. `replaceSearch` keeps `history.state` (React Router
bookkeeping) and the hash.
*Files*: `url/filterParams.ts` and `ServerGrid.tsx`.
*Tests* (`G_05_urlFilters.test.tsx`): `G_05_keys_are_namespaced_per_grid`, `G_05_values_are_encoded_exactly_once`,
`G_05_clearing_one_grid_leaves_other_grids_and_other_params_alone`, `G_05_a_grid_reads_only_its_own_keys`,
`G_05_nothing_is_rewritten_when_this_grid_has_nothing_to_change`,
`G_05_clear_all_on_one_grid_keeps_the_other_grids_url_filters`.

### G-6: Font Awesome classes and emoji
*Now*: every icon is from lucide-react.
- Sort indicator: `ArrowUpDown` / `ArrowUp` / `ArrowDown`.
- Column menu: `ArrowUp` / `ArrowDown`, `X`, `Funnel` / `FunnelX`, `Pin` / `PinOff`,
  `MoveHorizontal`, `Layers`, `Sigma`, `EyeOff`, `Columns3`, `Eye` and `ChevronRight`. Its
  button in the heading is `EllipsisVertical`, the one in a row `MoreHorizontal`.
- Row menu: `Eye`, `SquarePen`, `Mail`, `Trash2`, and what the host gives its own items.
- Column chooser: a `GripVertical` drag handle.
- Error state: words only, with `RefreshCw` on "Try again".
- Empty state: a sentence, with the host's `emptyIcon` when it gives one (`Inbox` is gone).
- Filter and group chips: `X`.
- Export toolbar and fallback toast: `Download`, `ChevronDown`, `LoaderCircle`, `Check`,
  `CircleAlert` and `X`.

The SVG paths that had been copied from Font Awesome are gone too.
*Tests* (`G_06_H_4_H_5_ui.test.tsx`): `G_06_the_sort_indicator_and_column_menu_render_svg_icons_not_fa_classes`,
`G_06_the_error_and_empty_states_use_icons_not_emoji`.

### G-7: CSS scoping, tokens, and one dark strategy
*Now*:
- Every rule is scoped with zero specificity: `:where(.medicore-grid) …`, or
  `.root:where(.medicore-grid)` for the grid's own root elements. No `*`, `body`, `html` or
  `#root` rule remains.
- Grid roots carry the class: ServerGrid, Grid, CardGrid, and the FilterDropdown portal.
- Literal colours are theme tokens, in the CSS and in 319 inline styles in the TSX. Light
  hairlines use `--color-rule*`. `'DM Sans'` is replaced by `var(--font-sans)`.
- Keyframes carry a `dg-` prefix.
- The global `<style>` blocks ServerGrid and GridFooter injected at render now live,
  scoped, in the stylesheet.
- `brand-*` classes became `pen-*` (the theme's accent ramp). The undefined
  `animate-slide-in` is replaced by the fallback toast's own `.dg-toast` and
  `dg-toast-in` rules.
- Dark mode is the `.dark` class only, through the theme's tokens. Nothing reads the class
  at render time any more.
- NSS's host-side grid re-skin (`apps/portal/src/styles/index.css`, around lines 100-229) is
  folded into `styles/Theme.css`, so the host adds nothing.

A real Tailwind 4 compile and a jsdom/browser render were used to check the light theme.
*Tests* (`G_07_G_13_H_1_H_3_static.test.ts`): `G_07_every_rule_is_scoped_to_the_grid_and_no_global_rule_remains`,
`G_07_no_literal_colours_or_DM_Sans_remain_and_dark_mode_is_the_class`,
`G_07_no_undefined_brand_or_animate_slide_in_classes`, `G_07_every_token_the_grid_reads_is_defined_by_the_theme`,
`G_07_the_theme_has_one_dark_strategy_and_keeps_the_tokens_the_grid_stands_on`.

### G-8: print HTML was not escaped
*Now*: both print paths (the export hooks' hidden iframe and the export modal's print
window) build their document with `buildPrintDocument`. It escapes the title, the headers
and every cell with `escapeHtml` (`& < > " '`). Orientation can only be `portrait` or
`landscape`.
*Files*: `print/escapeHtml.ts`, `print/printDocument.ts`, `hooks/useExportHandlers.ts` and `ExportModal.tsx`.
*Tests* (`G_08_printEscaping.test.tsx`): `G_08_escapeHtml_escapes_the_five_html_special_characters`,
`G_08_title_headers_and_cells_are_escaped`, `G_08_the_orientation_can_only_be_one_of_two_keywords`,
`G_08_useExportHandlers_print_frame_is_escaped`, `G_08_export_modal_print_window_is_escaped`.
The last two use `<script>` and `<img onerror>` payloads.

### G-9: SheetJS 0.20.3
*Now*: `import * as XLSX from 'xlsx'` resolves to SheetJS 0.20.3 from the CDN tarball, and
the lockfile carries no `xlsx@0.18`.
*Tests* (`H_2_G_09_formats.test.ts`): `G_09_the_imported_xlsx_is_0_20_3`, `G_09_the_manifest_and_lockfile_carry_no_xlsx_0_18`.

### G-10: hard-coded `defaultSortColumn = "id"`
*Now*: `defaultSortColumn` has no default. The sort a request carries is resolved in this
order:
1. The URL, the host's `defaultSortColumn`, or the user's last choice.
2. Otherwise, `defaultSort` from the column-access response.
3. Otherwise, nothing: no `sortColumn` or `sortDirection` is sent, and the server applies
   its own default.

A sort on a restricted column or on a `sortable:false` column is never sent. After the user
clears the sort, nothing is sent. Header and menu reflect the effective sort. The column
menu's sort items now send an explicit direction, and "Clear Sort" sends no sort.
*Files*: `request/sort.ts`, `request/buildRequest.ts`, `ServerGrid.tsx`, `components/Grid.tsx` and `GridHeader.tsx`.
*Tests* (`G_10_defaultSort.test.tsx`): `G_10_a_request_without_a_sort_carries_no_sortColumn`,
`G_10_the_access_response_default_sort_is_used_when_nothing_else_set_one`,
`G_10_a_url_or_host_sort_wins_over_the_default`, `G_10_a_sort_the_server_would_reject_is_never_sent`,
`G_10_after_the_user_clears_the_sort_nothing_is_sent`, `G_10_without_any_sort_the_first_request_has_no_sortColumn`,
`G_10_the_grid_definitions_default_sort_is_shown_and_sent`,
`G_10_a_column_the_server_will_not_sort_is_never_the_sort_and_offers_no_sort`,
`G_10_clear_sort_from_the_menu_sends_no_sortColumn`.

### G-11: column order and pinning were not persisted
*Now*: `updateColumns` applies order and pinning as well as visibility and width
(`applyColumnUpdates`). The save payload sends every persistable column in display order,
with `sortOrder` set to its index and `isPinned`. On load, columns with a `sortOrder` come
first in ascending order; the rest keep their definition order, so a column added since the
last save lands at the end. `isPinned: null` keeps the definition's pin. Load and save go
through `columnAccess.getMine` / `saveMine`, because the `gridSettings` shim's DTO has no
order field.
*Files*: `settings/columnSettings.ts` and `settings/useGridSettings.ts`.
*Tests* (`G_11_columnSettings.test.tsx`): `G_11_the_save_payload_carries_sortOrder_and_isPinned`,
`G_11_order_and_pinning_are_restored_on_load`,
`G_11_columns_without_a_saved_position_keep_their_definition_order_at_the_end`,
`G_11_updateColumns_applies_the_grids_order_and_pinning_not_just_visibility_and_width`,
`G_11_a_reorder_and_a_pin_are_saved_with_sortOrder_and_isPinned`.

### G-12: `blank` / `notBlank` filters were dropped
*Now*: one rule, `isActiveCondition`, says that a valueless operator is active. It is used
by `handleFilter`, the URL restore, the filter chips, the header's active-filter check and
the request builder. Valueless operators go out with `value: ""`.
*Files*: `request/filters.ts`, `url/filterParams.ts`, `ServerGrid.tsx`, `Grid.tsx`,
`GridHeader.tsx` and `FilterDropdown.tsx`.
*Tests* (`G_12_valuelessFilters.test.tsx`): `G_12_blank_and_notBlank_count_as_active_without_a_value`,
`G_12_value_less_conditions_are_sent_with_an_empty_value`, `G_12_value_less_conditions_survive_the_url_round_trip`,
`G_12_a_blank_filter_restored_from_the_url_is_sent_and_shown`,
`G_12_applying_not_blank_from_the_filter_dialog_reaches_the_server`.

### G-13: grid CSS was imported twice
*Now*: the side-effect imports in `ServerGrid.tsx` and `Grid.tsx` are removed. The host
imports `@medicore/data-grid/styles.css` once; that export is unchanged and now includes
`Theme.css`.
*Tests*: `G_13_no_component_imports_a_stylesheet`, `G_13_the_package_exports_one_stylesheet_that_holds_all_of_it`.

### H-1: bearer token in the console
*Now*: every `console.log` is gone from both packages (53 occurrences in the NSS source),
including `"Final Axios Config:"`. The remaining `console.warn` / `console.error` calls are for real
faults, and they log a caught error only as a summary (`safeErrorSummary` /
`describeError`: message, status, code). They never log the error object itself, because
an axios error carries `config.headers`.
*Tests*: `H_1_there_is_no_console_log_in_either_package`, `H_1_no_log_call_is_handed_request_config_or_headers`,
`H_1_a_caught_error_is_logged_only_as_a_summary` (data-grid), `H_1_there_is_no_console_log_in_data_export` (data-export).

### H-2: CSV formula injection
*Now*: `neutralizeFormula` puts a `'` in front of any value that starts with `=`, `+`,
`-`, `@`, a tab or a carriage return. The result then gets RFC 4180 quoting (`csvField`).
Excel output writes typed string cells (`t:'s'`), never formulas, so no prefix is needed
there. A round-trip test through the real xlsx format pins this.
*Files*: `formats/csvSafe.ts`, `formats/csv.ts` and `formats/excel.ts`.
*Tests* (`H_2_G_09_formats.test.ts`): `H_2_values_starting_with_a_formula_trigger_are_prefixed_with_a_quote`,
`H_2_numbers_and_plain_text_are_left_alone`, `H_2_rfc4180_quoting_still_applies_after_neutralising`,
`H_2_a_whole_csv_file_is_safe_and_keeps_its_bom_and_crlf`, `H_2_excel_writes_text_cells_never_formulas`.

### H-3: one React
*Now*: the lockfile holds one React for the app and both packages. That was 18.3.1 at the
port and is React 19 since Phase 7. `corepack pnpm why -r react` reports
*"Found 1 version of react"*.
*Test*: `H_3_the_lockfile_resolves_react_and_react_dom_to_one_version_only`.

### H-4: notifications bypassed `adapters.toast`
*Now*: ServerGrid's notifications (load errors, export results, truncation)
go through `notify()` to `adapters.toast.show(message, type)`. GridBody's invite-action
callback uses `adapters.toast` as well. The grid's own toast (`FallbackToast`,
`.dg-toast`) renders only when the host gave no toast adapter. User-facing grid strings go
through `adapters.i18n`, with English fallbacks (§8).
*Tests*: `H_4_a_fetch_error_is_raised_through_adapters_toast`, `H_4_an_empty_list_is_said_in_the_table_and_raises_no_toast`,
`H_4_the_grids_own_toast_is_only_a_fallback_when_no_adapter_is_given`, `H_4_host_translations_are_used_for_grid_messages`.

### H-5: props declared but ignored
*Now*:
- `emptyMessage` and `emptyIcon` reach the empty state (ServerGrid → Grid → GridBody).
- `updateGridData` is removed.
- The unused `initialFilters` destructuring is removed.
- `ServerGridProps` is exported from the package index.

*Tests*: `H_5_emptyMessage_and_emptyIcon_are_rendered`, `H_5_ServerGridProps_is_exported_from_the_package_index`.

---

## 4. Adapter interface extensions

These match `docs/11-phase1-api-contract.md` §6 field for field. All other slots and
signatures are unchanged.
```ts
interface ColumnAccessItemDto {
  // …existing: field, allowedToView, displayName, sortOrder, width, aggregateType, isPinned
  dataType?: 'string' | 'number' | 'boolean' | 'date' | 'datetime' | 'time' | 'uuid';
  filterable?: boolean;
  sortable?: boolean;
  exportable?: boolean;
  aggregate?: string | null;
  /** @deprecated still honoured: treated as an absent (restricted) column */
  isTenantRestricted?: boolean;
}
interface GridColumnAccessResponseDto {
  // …existing: gridId, columns, lastModified
  defaultSort?: { column: string; direction: 'asc' | 'desc' } | null;
  maxPageSize?: number;
  maxExportRows?: number;
  exportable?: boolean;
}
```
How the grid uses the metadata (`mergeColumnMeta`):
- The host's own `sortable` / `filterable` / `exportable` value is kept where the host set
  one. A server `false` always wins. A value the host left undefined is filled from the
  server.
- `dataType` fills an undefined host `dataType`.
- `aggregate` (`avg` becomes `average`) becomes the column's default footer aggregate; a
  user's saved aggregate still wins.

What that means in the UI:
- **`sortable:false`**: no sort icon, no sort items in the column menu, and the column is
  never sent as the sort.
- **`filterable:false`**: no header-search box and no "Filter" menu item.
- **WEB-318**: typed columns (`number`, `boolean`, `date`, `datetime`, `time`, `uuid`)
  search with `equals`; text columns search with `contains`.
- **`exportable:false`**: the column is left out of the export modal and the export hooks.
- `maxPageSize` and the response-level `exportable` are typed and passed through, but the
  grid does not act on them yet (see §7).

---

## 5. Behaviour preserved on purpose

- **WEB-316 lean payload**: `leanColumns.test.ts` passes unchanged (8 tests). The first
  request is still held until `columnsReady`, and an export can narrow `columns` to the
  columns ticked in the dialog.
- **WEB-318 typed header search**: `WEB_318_typed_header_search_compares_with_equals_and_text_with_contains`.
  The infinite-scroll "first response after a filter change replaces the rows" rule is kept.
- **WEB-319**: the export registry's fetcher exports the grid's live filters and sort.
  This is asserted in `G_01_export_all_asks_for_maxExportRows_with_export_true_and_warns_when_capped`.
- Kept as they were: per-grid sort URL keys (`sort_field_{gridId}`), the 500 ms fetch
  debounce, infinite scroll, grouping and subtotals, the context menus, the column chooser,
  resize and best-fit, the export modal UX, the print-agent path, and `gridFormat`.

---

## 6. Deviations from the brief, and why

1. **G-1 row window.** The brief asks for `endRow = startRow + maxExportRows`. An export
   always starts at row 0, so the request sends `startRow: 0, endRow: maxExportRows`,
   which is the same thing. The warning is an i18n key (`grid.export.truncated`) with the
   brief's English text as its fallback.
2. **G-2 is enforced in three places**, not only the settings hook: ServerGrid,
   `useGridSettings` and `useColumnAccessFilter`, sharing one request. That way a host that
   hands ServerGrid its raw column list is still safe. Of the brief's two options, "key on
   gridId, host clears on logout by remounting" is the one taken: the cache lives in
   `<GridAdapterProvider>`, so the host must remount it with `key={userId}`.
3. **G-4 uses abort-and-supersede**, one of the two options in the brief, rather than a
   queue. The abort only cancels on the wire if the host's `http` adapter forwards
   `signal`; otherwise the stale response is simply ignored.
4. **G-5 without a `gridId`.** A grid with no `gridId` has nothing to namespace with, so it
   keeps the legacy `filter_{field}` keys, though it still touches only its own fields.
   `replaceSearch` now keeps `history.state`; NSS replaced it with `{}`, which breaks
   React Router's back/forward bookkeeping.
5. **G-10 menu sort items send an explicit direction.** They used to send the header's
   toggle step while showing their own choice. "Clear Sort" means no sort at all, so no
   `sortColumn` is sent. This is a small behaviour change, needed for G-10.
6. **G-11 loads and saves through `columnAccess`**, not `gridSettings`, because
   `GridSettingsAdapter`'s DTO has no field for the order. The `gridSettings` slot stays
   for compatibility, and only its delete methods are used.
7. **H-2 exempts pure numeric strings.** `-12.50` and `+44` are not prefixed, even though
   OWASP would prefix every trigger character, because prefixing would corrupt signed
   amounts stored as text. There is no function call in them to abuse. Excel output is not
   prefixed because it writes typed string cells, not formulas.
8. **H-3 check.** `corepack pnpm why react` at the workspace root prints nothing, because
   the root package has no react dependency. `corepack pnpm why -r react` is the meaningful
   form: "Found 1 version of react".
9. **H-5 other ignored props.** `showStats`, `actions`, `containerWidth`, `orFilters` and
   `onSelectAllFromHeader` are marked `@deprecated`, not removed, because removing them
   would break host code that still passes them.
10. **Metadata fills gaps.** A host column with `filterable` undefined now gets a filter
    when the server says `filterable:true`. Before, it got none. This is how the adapter
    extension was specified: respect the server's metadata where it is available.
11. **Lint and typecheck configuration.** Each ported package has a `.oxlintrc.json` that
    extends the root config unchanged, `no-console` included, and downgrades only legacy
    jsx-a11y and React-compiler rules to warnings (§7). The tsconfig relaxation is the one
    the brief allows.
12. **Beyond the brief**: a StrictMode fix in the request gate (G-4 section); H-1 widened
    from `console.log` to raw errors in `console.warn` / `console.error`; the NSS host
    re-skin folded into `Theme.css`; and new pure helpers exported from both package barrels.

---

## 7. Port debt and known issues

- **Relaxed tsconfig.** In both ported packages, `strict`, `noImplicitAny`,
  `strictNullChecks` and `noUncheckedIndexedAccess` are false. Tighten per file, starting
  with `strictNullChecks`. The rest of the workspace stays strict.
- **138 oxlint warnings, 0 errors.** They come from the rules downgraded in the package
  `.oxlintrc.json` files: click handlers on `<div>` menu items, icon-only buttons without
  labels, and effects that set state or read refs during render. All of it is carried-over
  UI; work it off file by file.
- **If the column-access request fails**, ServerGrid falls back to the host's column list,
  so restricted columns render empty (the pre-G-2 look) until "Try again" or a later load
  succeeds. The server still enforces access. `useColumnAccessFilter` fails closed instead
  (empty column list, bounded retries).
- **`maxPageSize` and the response-level `exportable`** are typed but not acted on. The
  grid's page sizes are host-chosen and must stay at or below 200. When `exportable` is
  false, the export buttons still show, and the server refuses the `export=true` request
  (it needs the export permission), so the export fails with the server's error.
- `Grid` keeps its own copy of the column list. ServerGrid remounts it (`key`) when the
  listed column set changes.
- Print and PDF documents use literal colours: they are separate documents without the
  theme's tokens.
- Carried over unchanged:
  - Best-fit column width measures cells with `document.querySelectorAll('table.grid-table …')`
    across the whole page.
  - `useGridData` (client-side grids only) calls `fetch` directly.
  - `GridPagination` is not used by ServerGrid.
- The fake adapters in `src/test/fakeAdapters.tsx` are test-only and are not exported.

---

## 8. i18n keys (English fallback in parentheses)

`grid.export.noData` (No data to export) · `grid.export.pdfDone` (PDF exported successfully) ·
`grid.export.csvDone` (CSV exported successfully) · `grid.export.pdfDoneCount` (PDF exported with {{count}} records) ·
`grid.export.csvDoneCount` (CSV exported with {{count}} records) · `grid.export.failed` (Failed to export data) ·
`grid.export.truncated` (Only the first {{count}} rows were exported.) ·
`grid.load.loading` (Loading…) · `grid.load.empty` (No records) ·
`grid.load.noMatches` (Nothing matches these filters.) · `grid.load.clearFilters` (Clear filters) · `grid.load.failed` (Failed to fetch data) ·
`grid.load.failedServer` (Failed to fetch data from server) · `grid.load.cancelled` (The request was cancelled.) ·
`grid.load.network` (Network error: Unable to connect to the API server…) ·
`grid.load.noResponse` (No response received from server…) · `grid.load.unknown` (Unknown error occurred)

The menus, the column chooser, the filter dialog and the export dialog are in plain English
in the code and have no keys yet; the export's sentences are together in
`packages/data-export/src/words.ts`.

---

## 9. Verification (run from `frontend/`, `COREPACK_ENABLE_DOWNLOAD_PROMPT=0`)

| Command | Result |
|---|---|
| `corepack pnpm --filter @medicore/data-grid typecheck` | exit 0 |
| `corepack pnpm --filter @medicore/data-grid test` | `Test Files 16 passed (16)` · `Tests 125 passed (125)` |
| `corepack pnpm --filter @medicore/data-export typecheck` | exit 0 |
| `corepack pnpm --filter @medicore/data-export test` | `Test Files 5 passed (5)` · `Tests 30 passed (30)` |
| `corepack pnpm exec oxlint packages` | exit 0 · 138 warnings, 0 errors |
| `corepack pnpm why -r react` | `Found 1 version of react` |

Two fixes were mutation-checked: each test fails when its fix is reverted. G-4's in-flight
sort test fails without the supersede logic, and H-1's raw-error test fails when a caught
error is logged directly.

---

## 10. Since the port: Medzivo's own grid

The look is the one in `frontend/DESIGN.md`. What follows is what somebody who works on a
list, or on these packages, has to know.

### 10.1 Icons
Lucide only, drawn with a line of 1.5px at every size: `strokeWidth={1.5} absoluteStrokeWidth`,
`aria-hidden`. Menus use `MENU_ICON` (15px, `components/GridMenu.tsx`), the export dialog
uses `Glyph` (`data-export/src/controls.tsx`). A button that is only an icon has an
`aria-label` and a `title`. No icon stands in a circle or a coloured square.

### 10.2 Words
Sentence case, plain English, no exclamation marks and no dashes between clauses. A menu
item says what it does ("Sort ascending", "Group by City", "Choose columns"). A failure says
what could not be done and what to do about it. The words somebody can use to find a control
(`aria-label`) are the words on the screen.

### 10.3 Empty lists
An empty list says so in the table, in one sentence, and raises no message in the corner.
- Nothing there yet: the screen's `emptyMessage`, or "No records".
- Filters are on: "Nothing matches these filters." with "Clear filters" under it. The
  screen's own sentence is not used then: it would say that there are no patients at all.
- `emptyIcon` is optional and off by default.

### 10.4 Headings and hidden columns
- The screen's own heading (`headerName`) wins. The server's `displayName` names only a
  column the screen left without a heading.
- A column the screen starts hidden (`visible: false`) stays hidden until somebody saves a
  choice for that list (`lastModified` is not null). From then on the saved choice wins.
- **Grouping is not a choice of columns.** A grouped column leaves the table while it is
  grouped, because its values are in the group headings, and comes back when the grouping
  goes. It is saved as shown, the chooser keeps it ticked with the note "Grouped by", and an
  export made meanwhile has it.
- "Reset to default" shows at once and saves nothing. The table keeps its own copy of the
  columns, and takes over the screen's new ones when they arrive (`columnsVersion`).
- The drawn width can be more than the saved one (`components/drawnWidth.ts`): room for the
  row's button, and for a whole date in the 16px search box of a touch screen.

### 10.5 Menus: how they are reached and where they are drawn
| | Mouse | Keyboard | Finger |
|---|---|---|---|
| Row | right-click, or the "Actions for this row" button in the first column, shown on hover | Shift+F10 or the menu key on the row; Tab reaches the button of the current row | rest for half a second |
| Column | right-click, or the "Options for …" button in the heading, shown on hover | Tab to that button, or the menu key on the heading | rest for half a second |

- The finger is timed by `interaction/longPress.ts`, because an iPhone sends no
  `contextmenu` event. Moving more than 10px, scrolling or a second finger ends the wait, and
  the tap that closes a menu does not open the record below it. A finger in a text box is left
  to the browser: that is how a phone selects and pastes.
- Ask `isFingerMenu` whether a finger caused a `contextmenu` event, not its `pointerType`:
  Firefox and Safari send it without one.
- Do not handle Shift+F10 in a `keydown`: the browser sends `contextmenu` for it, and the menu
  would open twice.
- Menus and the column chooser are drawn on `<body>` through `components/GridPortal.tsx`
  (the filter dialog has had a portal of its own all along). A `<div>` may not stand in a
  `<table>`, and a menu may not be cut off by the table's edge. The portal carries the
  `medicore-grid` class, so the grid's rules reach it. React events still bubble
  through the component tree, not the page: a menu stops its own clicks.
- The window events `groupByColumn` and `columnResize` are gone. The header calls
  `onGroupBy` and `onColumnResize`.

### 10.6 The first request
- One that fails at once is tried once more, half a second later, as before. The skeleton
  now stays until that second answer: the error used to flash up and vanish. If the second
  one fails too, the error and its message appear, once. A failure that takes longer than
  the half second is shown right away.
- `onDataChange` is not called before the first answer.
- A failed request leaves no rows: `setTotalRecords(0)` and `onDataChange([])` go out, then
  `onLoadFailed()`. A screen with a count above its list takes the count away there, or it
  reads "0 patients" over "Failed to load patients". `getGridTotalPeek` answers `null` until
  rows have come, so the export dialog names no number either.

### 10.7 Exports
- The days of a date filter are the reader's own (`filterRows.ts`). `toISOString()` gave the
  day before the one picked, everywhere east of London. Both days count whole, and a value
  without a time is that day in every zone.
- Each date box has its own options object. `react-flatpickr` writes its handlers into the
  one it is given, and with one for both a day picked in "From" was set in "To" as well.
- The export's messages stand in the app's corner, on top of the app's own
  (`useHostMessages.ts` finds these by `data-toast`).
- What is in a file or on paper has not changed.

### 10.8 Stylesheets
The host still imports `@medicore/data-grid/styles.css` once. Inside it:
- `Grid.css`: the table, from its frame to its foot, and what changes under a finger.
- `ServerGrid.css`: what stands in for the table: the skeleton, the failure, the cards.
- `Theme.css`: what opens over it: menus, the chooser, the filter dialog, the fallback toast.

Every selector contains `.medicore-grid`, sizes and colours come from the theme's tokens, and
sides are logical (`inline-start`, not `left`), so a right-to-left page needs nothing of its
own. The till's sizes (`--pos-*`) are gone from the theme. On touch (`hover: none`) nothing
depends on hovering: a row's "More" button is always drawn there, 40px wide, except where the
menu only opens the row; the menus open under a finger that rests, too. A column may say how wide
it is drawn on a phone (`phoneWidth`); the saved width stays the person's own.

Tests for this section: `data-grid/src/__tests__/rowAndColumnMenus.test.tsx`,
`G_03_G_04_requests.test.tsx`, `data-export/src/__tests__/exportDays.test.tsx` and
`exportMessages.test.tsx`.

### 10.9 Added to the interface
- `Column.exportText(value, row)`: the words a file or a printed list has for a cell, where the
  screen shows a word for a code. Without it the value goes out as before. It may read any field
  of the row, also one that is not ticked: the export dialog no longer cuts the rows down to the
  ticked columns, the writers pick those themselves. A field no column shows has to be among the
  list's `requiredFields`, or the server does not send it.
- `Column.booleanLabels`: what a yes/no column's filter calls its two answers.
- `hidden` on a row-menu entry: leaves it out on the rows where it makes no sense.
- `filterBar` (`GridFilterBar`): one "Clear filters" button for the grid and the toolbar over
  it. The grid says whether anything is set in it and how to clear it; its own "Clear all" is
  not drawn then, and the button in an empty table clears both. Without it nothing changes.
- `spareALittle` (`drawnWidth.ts`): a table up to 5% wider than its frame takes that much from
  its widest word columns instead of scrolling sideways. The saved widths do not change.
- `unsorted` on `ServerGrid`: the order for as long as the person has chosen none, in place of the
  list's default. It may change while the list is open; the rows and the arrow follow.
- A row menu opened from its button on a device without a mouse gets the same layer under it as one
  opened by a resting finger: the tap that closes it opens no record.
- A printed date or time is written in full in the host's format, whatever the cell draws (a link, a
  button, a phone's date without its year). `exportText` still goes first.
- `Column.searchFilters(typed)`: what a typed text asks for when one condition on the column is not
  enough, because the cell says two things ("Planned, overdue", "135/82"). It answers with conditions
  on any fields of the list, or with null for the usual search. A field the caller may not see is never
  sent. A number column that has it gets a text box that takes figures, spaces and `/ . -`.
