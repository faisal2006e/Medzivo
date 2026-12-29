import React, { useState, useRef, useEffect, useLayoutEffect } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import type {
  FilterConfig,
  FilterLogic,
} from "../types/grid"
import { isValuelessOperator } from "../request/filters"
import { tryGetGridAdapters } from "../adapters/GridAdapterProvider"

type FilterOperator =
  | 'equals'
  | 'notEquals'
  | 'contains'
  | 'notContains'
  | 'like'
  | 'notLike'
  | 'startsWith'
  | 'endsWith'
  | 'greaterThan'
  | 'greaterThanOrEqual'
  | 'lessThan'
  | 'lessThanOrEqual'
  | 'between'
  | 'blank'
  | 'notBlank'

interface FilterCondition {
  id: string;
  value: string;
  operator: FilterOperator | string;
}

interface FilterDropdownProps {
  field: string
  column: { field: string; headerName?: string; dataType?: string }
  filterConfig: FilterConfig
  onFilterChange: (
    field: string,
    conditions: FilterCondition[],
    logic: FilterLogic
  ) => void
  onClose: () => void
  position?: { x: number; y: number } | null
}

const EDGE_GAP = 8
const ICON = { strokeWidth: 1.5, absoluteStrokeWidth: true, "aria-hidden": true } as const

export const FilterDropdown: React.FC<FilterDropdownProps> = ({
  field,
  column,
  filterConfig,
  onFilterChange,
  onClose,
  position,
}) => {
  const currentFilter = filterConfig[field]
  // Typed columns compare; only text LIKE-matches (WEB-318). `uuid`, `boolean`
  // and the date types arrive from the server's column metadata.
  const defaultOperator =
    column.dataType && column.dataType !== "string" && column.dataType !== "email" && column.dataType !== "url"
      ? "equals"
      : "contains"
  const dropdownRef = useRef<HTMLDivElement>(null)

  const getFilterOperators = (
    dataType: string = "string"
  ): { value: FilterOperator; label: string }[] => {
    // An identifier or a flag has no order and no substring: the server
    // ignores relational and text operators on them.
    if (dataType === "uuid" || dataType === "boolean") {
      return [
        { value: "equals", label: "Is" },
        { value: "notEquals", label: "Is not" },
        { value: "blank", label: "Is empty" },
        { value: "notBlank", label: "Is not empty" },
      ]
    }

    if (dataType === "number") {
      return [
        { value: "equals", label: "Is" },
        { value: "notEquals", label: "Is not" },
        { value: "greaterThan", label: "More than" },
        { value: "greaterThanOrEqual", label: "At least" },
        { value: "lessThan", label: "Less than" },
        { value: "lessThanOrEqual", label: "At most" },
        { value: "blank", label: "Is empty" },
        { value: "notBlank", label: "Is not empty" },
      ]
    }

    if (dataType === "date" || dataType === "time" || dataType === "datetime") {
      return [
        { value: "equals", label: "Is" },
        { value: "notEquals", label: "Is not" },
        { value: "greaterThan", label: "After" },
        { value: "greaterThanOrEqual", label: "On or after" },
        { value: "lessThan", label: "Before" },
        { value: "lessThanOrEqual", label: "On or before" },
        { value: "blank", label: "Is empty" },
        { value: "notBlank", label: "Is not empty" },
      ]
    }

    // Default string operators
    return [
      { value: "contains", label: "Contains" },
      { value: "notContains", label: "Does not contain" },
      { value: "like", label: "Matches pattern" },
      { value: "notLike", label: "Does not match pattern" },
      { value: "equals", label: "Is" },
      { value: "notEquals", label: "Is not" },
      { value: "startsWith", label: "Starts with" },
      { value: "endsWith", label: "Ends with" },
      { value: "blank", label: "Is empty" },
      { value: "notBlank", label: "Is not empty" },
    ]
  }

  const filterOperators = getFilterOperators(column.dataType)
  const [conditions, setConditions] = useState<FilterCondition[]>(
    currentFilter?.conditions && currentFilter.conditions.length > 0
      ? currentFilter.conditions
      : [{ id: Date.now().toString(), value: "", operator: defaultOperator }]
  )
  const [logic, setLogic] = useState<FilterLogic>(currentFilter?.logic || "AND")
  // Enter in the date field hands over the day and applies in one key press,
  // before the panel is drawn again: Apply reads the conditions from here.
  const latestConditions = useRef(conditions)
  useLayoutEffect(() => {
    latestConditions.current = conditions
  }, [conditions])

  // Update local state when currentFilter changes (e.g., when loaded from URL)
  useEffect(() => {
    if (currentFilter?.conditions && currentFilter.conditions.length > 0) {
      setConditions(currentFilter.conditions)
      setLogic(currentFilter.logic || "AND")
    }
  }, [currentFilter])

  // The host's calendar is drawn on <body>, but React still brings its presses
  // through this panel (`onMouseDown` below), and before `document` hears them.
  const pressedInside = useRef(false)

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const inside = pressedInside.current
      pressedInside.current = false
      if (
        !inside &&
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        onClose()
      }
    }

    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [onClose])

  // Beside where it was asked for, and always whole inside the window. Placed
  // after every render: another condition makes the panel taller.
  useLayoutEffect(() => {
    const el = dropdownRef.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const clamp = (at: number, size: number, room: number) =>
      Math.max(EDGE_GAP, Math.min(at, room - size - EDGE_GAP))
    // From the same corner as the menu it was chosen in (GridMenu).
    const x = position?.x ?? 0
    const start = getComputedStyle(el).direction === "rtl" ? x - width : x
    el.style.left = `${clamp(start, width, window.innerWidth)}px`
    el.style.top = `${clamp(position?.y ?? 0, height, window.innerHeight)}px`
  })

  // The focus goes back to the heading or the chip the panel was opened from,
  // not to the top of the page. (A layout effect: it looks before the panel
  // takes the focus, and its clean-up runs while the panel is still there.)
  useLayoutEffect(() => {
    const panel = dropdownRef.current
    const opener = document.activeElement as HTMLElement | null
    return () => {
      if (panel?.contains(document.activeElement) && opener?.isConnected) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [])

  // The reader opened this to type a value: start there.
  useEffect(() => {
    const panel = dropdownRef.current
    const start = panel?.querySelector<HTMLElement>("input") ?? panel?.querySelector<HTMLElement>("select")
    start?.focus({ preventScroll: true })
  }, [])

  const addCondition = () => {
    const newCondition: FilterCondition = {
      id: Date.now().toString(),
      value: "",
      operator: defaultOperator,
    }
    setConditions([...conditions, newCondition])
  }

  const removeCondition = (id: string) => {
    if (conditions.length > 1) {
      setConditions(conditions.filter((c) => c.id !== id))
    }
  }

  const updateCondition = (
    id: string,
    field: keyof FilterCondition,
    value: any
  ) => {
    const next = latestConditions.current.map((c) =>
      c.id === id ? { ...c, [field]: value } : c
    )
    latestConditions.current = next
    setConditions(next)
  }

  const handleApply = () => {
    const validConditions = latestConditions.current.filter((c) => {
      // G-12: blank / notBlank need no value.
      if (isValuelessOperator(c.operator)) {
        return true
      }
      return c.value && c.value.trim() !== ""
    })
    onFilterChange(field, validConditions, logic)
    // Applying is a commit — close, like every other dialog in the app. The
    // conditions are preserved in filterConfig, so reopening shows them again
    // (the active-filter chip reopens this dialog for editing).
    onClose()
  }

  const handleClear = () => {
    const clearedConditions = [{ id: Date.now().toString(), value: "", operator: defaultOperator }]
    setConditions(clearedConditions)
    onFilterChange(field, [], logic)
    // Keep the dropdown open after clearing
    // onClose() - commented out to retain filter dropdown
  }

  const hasMultipleConditions = conditions.length > 1
  // A day is asked for in the clinic's own format, as in the search row: the
  // browser's date box follows the browser's language ("mm/dd/yyyy").
  const HostDateInput = column.dataType === "date" ? tryGetGridAdapters()?.DateInput : undefined
  const applyOnEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleApply()
  }
  const columnName = column.headerName || column.field

  const dropdownContent = (
    <div
      ref={dropdownRef}
      // Portalled to <body>, outside the grid: `medicore-grid` carries the
      // package stylesheet's scope (G-7) to it.
      className="medicore-grid filter-dropdown-portal"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="dialog"
      aria-label={`Filter ${columnName}`}
      onMouseDown={() => {
        pressedInside.current = true
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="filter-dropdown-header">
        <span className="filter-dropdown-title">{columnName}</span>
        <button type="button" className="filter-close-button" onClick={onClose} aria-label="Close">
          <X size={16} {...ICON} />
        </button>
      </div>

      {hasMultipleConditions && (
        <select
          value={logic}
          onChange={(e) => setLogic(e.target.value as FilterLogic)}
          className="filter-field filter-logic-select"
          aria-label="How the conditions combine"
        >
          <option value="AND">Match all</option>
          <option value="OR">Match any</option>
        </select>
      )}

      <div className="filter-conditions">
        {conditions.map((condition) => (
          <div key={condition.id} className="filter-condition">
            <div className="filter-condition-fields">
              <select
                value={condition.operator}
                onChange={(e) =>
                  updateCondition(
                    condition.id,
                    "operator",
                    e.target.value as FilterOperator
                  )
                }
                className="filter-field filter-operator-select"
                aria-label="Condition"
              >
                {filterOperators.map((op) => (
                  <option key={op.value} value={op.value}>
                    {op.label}
                  </option>
                ))}
              </select>

              {/* "Is empty" asks for nothing more. */}
              {!isValuelessOperator(condition.operator) && HostDateInput && (
                <div className="has-picker">
                  <HostDateInput
                    value={condition.value}
                    onChange={(next) => updateCondition(condition.id, "value", next)}
                    onKeyDown={applyOnEnter}
                    ariaLabel="Value"
                    className="filter-field filter-value-input"
                  />
                </div>
              )}
              {!isValuelessOperator(condition.operator) && !HostDateInput && (
                <input
                  type={
                    column.dataType === "date"
                      ? "date"
                      : column.dataType === "time"
                      ? "time"
                      : column.dataType === "datetime"
                      ? "datetime-local"
                      : "text"
                  }
                  value={condition.value}
                  onChange={(e) =>
                    updateCondition(condition.id, "value", e.target.value)
                  }
                  onKeyDown={applyOnEnter}
                  aria-label="Value"
                  className="filter-field filter-value-input"
                />
              )}
            </div>

            {hasMultipleConditions && (
              <button
                type="button"
                className="remove-condition-button"
                onClick={() => removeCondition(condition.id)}
                title="Remove condition"
                aria-label="Remove condition"
              >
                <X size={14} {...ICON} />
              </button>
            )}
          </div>
        ))}
      </div>

      <button type="button" className="add-condition-button" onClick={addCondition}>
        Add condition
      </button>

      <div className="filter-actions">
        <button type="button" className="filter-button clear" onClick={handleClear}>
          Clear
        </button>
        <button type="button" className="filter-button apply" onClick={handleApply}>
          Apply
        </button>
      </div>
    </div>
  )

  return createPortal(dropdownContent, document.body)
}
