import React, { useId, useLayoutEffect, useRef } from "react"
import { GripVertical, X } from "lucide-react"
import type { Column } from "../types/grid"
import { GridPortal } from "./GridPortal"

/*
 * "Choose columns": which columns the table shows, and in what order. It only
 * draws the choice — GridHeader keeps the staged changes, and they reach the
 * grid on Apply.
 */

interface ColumnChooserDialogProps {
  /** Every column, for deciding whether a search box is worth its room. */
  columnCount: number
  /** The columns listed: in the staged order, narrowed by the search. */
  columns: Column[]
  searchTerm: string
  onSearch: (term: string) => void
  isVisible: (field: string) => boolean
  /** The rows are grouped by it: ticked or not, it has no column while they are. */
  isGrouped: (field: string) => boolean
  onToggle: (field: string) => void
  onGripPointerDown: (field: string) => (e: React.PointerEvent) => void
  /** Offered when the grid keeps settings on the server. */
  onReset?: () => void
  isResetting: boolean
  onCancel: () => void
  onApply: () => void
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select, a[href]'

export const ColumnChooserDialog: React.FC<ColumnChooserDialogProps> = ({
  columnCount,
  columns,
  searchTerm,
  onSearch,
  isVisible,
  isGrouped,
  onToggle,
  onGripPointerDown,
  onReset,
  isResetting,
  onCancel,
  onApply,
}) => {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useLayoutEffect(() => {
    const panel = panelRef.current
    const opener = document.activeElement as HTMLElement | null
    panel?.focus({ preventScroll: true })
    return () => {
      if (panel?.contains(document.activeElement) && opener?.isConnected) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
      return
    }
    if (e.key !== "Tab" || !panelRef.current) return
    const stops = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (stops.length === 0) return
    const first = stops[0]
    const last = stops[stops.length - 1]
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === panelRef.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && at === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <GridPortal>
      <div className="grid-dialog-scrim" onClick={onCancel}>
        <div
          ref={panelRef}
          className="grid-dialog"
          // Not a <dialog>: the browser's own box, centring and focus rules would have to be undone.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
        >
          <div className="grid-dialog-head">
            <h2 id={titleId} className="grid-dialog-title">
              Choose columns
            </h2>
            <button type="button" className="filter-close-button" onClick={onCancel} aria-label="Close">
              <X size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            </button>
          </div>

          <div className="grid-dialog-body">
            {columnCount > 10 && (
              <input
                type="text"
                className="filter-field"
                placeholder="Find a column"
                aria-label="Find a column"
                value={searchTerm}
                onChange={(e) => onSearch(e.target.value)}
              />
            )}

            <div className="grid-chooser-list">
              {columns.map((column) => (
                <label key={column.field} data-chooser-field={column.field} className="grid-chooser-row">
                  <input
                    type="checkbox"
                    checked={isVisible(column.field)}
                    onChange={() => onToggle(column.field)}
                  />
                  <span className="grid-chooser-name">{column.headerName}</span>
                  {isGrouped(column.field) && <span className="grid-chooser-note">Grouped by</span>}
                  <span
                    className="grid-chooser-grip"
                    onPointerDown={onGripPointerDown(column.field)}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                    }}
                    title="Drag to reorder column"
                    aria-label="Drag to reorder column"
                  >
                    <GripVertical size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                  </span>
                </label>
              ))}
              {columns.length === 0 && <p className="grid-empty-message">No column has this name.</p>}
            </div>
          </div>

          <div className="grid-dialog-foot">
            {/* Back to the default grid settings (allowed columns + admin-defined
                order). Only shown when the page wires a gridId. Clears this
                user's per-grid customizations. */}
            {onReset && (
              <button
                type="button"
                className="dg-button is-quiet"
                onClick={onReset}
                disabled={isResetting}
                title="Clear your column customizations and restore the default settings for this grid"
              >
                {isResetting ? "Resetting…" : "Reset to default"}
              </button>
            )}
            <span className="grid-dialog-gap" />
            <button type="button" className="dg-button" onClick={onCancel}>
              Cancel
            </button>
            <button type="button" className="dg-button is-primary" onClick={onApply}>
              Apply
            </button>
          </div>
        </div>
      </div>
    </GridPortal>
  )
}
