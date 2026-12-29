import React, { useState, useMemo } from "react"
import { gridFormat } from "../adapters/format"
import { GridMenu, GridMenuDivider, GridMenuItem } from "./GridMenu"

// Aggregate types
export type AggregateType = "sum" | "min" | "max" | "count" | "average" | "none"

// Interface for column aggregate settings
export interface ColumnAggregate {
  field: string
  type: AggregateType
}

/** The totals a column can show, in the order both menus list them. */
export const AGGREGATE_CHOICES: Array<{ type: AggregateType; label: string }> = [
  { type: "sum", label: "Sum" },
  { type: "min", label: "Min" },
  { type: "max", label: "Max" },
  { type: "count", label: "Count" },
  { type: "average", label: "Average" },
]

interface GridFooterProps {
  columns: Array<{
    field: string
    headerName: string
    type?: string
    visible?: boolean
    width?: number
    dataType?: string
  }>
  data: any[]
  showCheckboxes?: boolean
  columnAggregates: Map<string, AggregateType>
  onAggregateChange: (field: string, type: AggregateType) => void
}

// Context menu position state
interface ContextMenuState {
  visible: boolean
  x: number
  y: number
  field: string
}

export const GridFooter: React.FC<GridFooterProps> = ({
  columns,
  data,
  showCheckboxes = false,
  columnAggregates,
  onAggregateChange,
}) => {
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    field: "",
  })

  const closeMenu = () => setContextMenu((prev) => ({ ...prev, visible: false }))

  // Close context menu when clicking outside
  React.useEffect(() => {
    if (!contextMenu.visible) return
    const handleClickOutside = (event: MouseEvent) => {
      if (!(event.target as Element | null)?.closest?.(".aggregate-context-menu")) {
        setContextMenu((prev) => ({ ...prev, visible: false }))
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [contextMenu.visible])

  // Calculate aggregate value for a column
  const calculateAggregate = useMemo(() => {
    return (field: string, type: AggregateType): string | number => {
      if (type === "none" || !data || data.length === 0) {
        return ""
      }

      // Get numeric values from data
      const values = data
        .map((row) => {
          const val = row[field]
          if (val === null || val === undefined || val === "") return null
          const num = parseFloat(val)
          return isNaN(num) ? null : num
        })
        .filter((val): val is number => val !== null)

      if (values.length === 0) {
        return type === "count" ? data.length : ""
      }

      // A column of whole numbers — head-counts, days marked — totals as a
      // whole number. Two decimals are for money, and "68.00 units" reads
      // as a rounding error rather than a count.
      const whole = values.every((val) => Number.isInteger(val))
      const shown = (val: number) => gridFormat().number(val, { decimals: whole ? 0 : 2 })

      switch (type) {
        case "sum":
          return shown(values.reduce((acc, val) => acc + val, 0))
        case "min":
          return shown(Math.min(...values))
        case "max":
          return shown(Math.max(...values))
        case "count":
          return data.length
        case "average":
          return gridFormat().number(values.reduce((acc, val) => acc + val, 0) / values.length, { decimals: 2 })
        default:
          return ""
      }
    }
  }, [data])

  // Handle right-click on footer cell
  const handleContextMenu = (e: React.MouseEvent, field: string) => {
    e.preventDefault()
    setContextMenu({ visible: true, x: e.clientX, y: e.clientY, field })
  }

  // Handle aggregate option selection
  const handleSelectAggregate = (type: AggregateType) => {
    onAggregateChange(contextMenu.field, type)
    closeMenu()
  }

  // Get display label for aggregate type
  const getAggregateLabel = (type: AggregateType): string =>
    type === "average" ? "Avg" : (AGGREGATE_CHOICES.find((choice) => choice.type === type)?.label ?? "")

  // Get visible columns (excluding action columns for aggregation but including for display)
  const visibleColumns = columns.filter((col) => col.visible !== false)
  const chosen = columnAggregates.get(contextMenu.field) ?? "none"

  return (
    <>
      <tfoot className="grid-footer">
        <tr>
          {/* Checkbox column placeholder */}
          {showCheckboxes && <td className="grid-footer-cell grid-check-cell" />}

          {/* Footer cells for each visible column */}
          {visibleColumns.map((col) => {
            const isActionColumn = col.dataType === "actions"
            const aggregateType = columnAggregates.get(col.field) || "none"
            const aggregateValue = isActionColumn ? "" : calculateAggregate(col.field, aggregateType)

            return (
              <td
                key={col.field}
                className={`grid-footer-cell${isActionColumn ? "" : " can-aggregate"}${
                  col.dataType === "number" ? " is-number" : ""
                }`}
                onContextMenu={!isActionColumn ? (e) => handleContextMenu(e, col.field) : undefined}
                title={!isActionColumn ? "Right-click to choose a total" : undefined}
              >
                {aggregateType !== "none" && aggregateValue !== "" && (
                  <div className="aggregate-display">
                    <span className="aggregate-label">{getAggregateLabel(aggregateType)}</span>
                    <span className="aggregate-value">{aggregateValue}</span>
                  </div>
                )}
              </td>
            )
          })}
        </tr>
      </tfoot>

      {contextMenu.visible && (
        <GridMenu
          label="Total"
          className="aggregate-context-menu"
          x={contextMenu.x}
          y={contextMenu.y}
          above
          onClose={closeMenu}
        >
          {AGGREGATE_CHOICES.map((choice) => (
            <GridMenuItem
              key={choice.type}
              checked={chosen === choice.type}
              onSelect={() => handleSelectAggregate(choice.type)}
            >
              {choice.label}
            </GridMenuItem>
          ))}
          <GridMenuDivider />
          <GridMenuItem checked={chosen === "none"} onSelect={() => handleSelectAggregate("none")}>
            No total
          </GridMenuItem>
        </GridMenu>
      )}
      {/* G-7: this component's rules live, scoped, in the package stylesheet. */}
    </>
  )
}
