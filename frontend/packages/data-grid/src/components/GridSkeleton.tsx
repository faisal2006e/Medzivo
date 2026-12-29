import React from "react"
import type { Column } from "../types/grid"

/*
 * The table before its first rows: the same frame, header, search row and row
 * height as the real one, with grey bars for the words. No column is named: on
 * the first load the grid may not know yet which ones this user may see (G-2).
 */

interface GridSkeletonProps {
  columns: Array<Pick<Column, "field" | "width" | "dataType">>
  rowCount: number
  showCheckboxes: boolean
  headerSearch: boolean
  /** The count bar is drawn under the rows. */
  hasFoot: boolean
  autoHeight: boolean
  /** Read out in place of the bars. */
  label: string
}

/** Widths of the bars, in per cent: uneven, as words are. */
const BAR_WIDTHS = [72, 48, 60, 40, 66, 52, 80]

const Bar: React.FC<{ width: string }> = ({ width }) => (
  <span className="skeleton-bar" style={{ width }} />
)

export const GridSkeleton: React.FC<GridSkeletonProps> = ({
  columns,
  rowCount,
  showCheckboxes,
  headerSearch,
  hasFoot,
  autoHeight,
  label,
}) => {
  const alignClass = (column: Pick<Column, "dataType">) =>
    column.dataType === "number" ? " is-number" : ""
  const tableWidth =
    (showCheckboxes ? 50 : 0) + columns.reduce((sum, column) => sum + (column.width || 120), 0)

  return (
    <div className="medicore-grid main-grid-app" aria-busy="true">
      <output className="dg-sr-only">{label}</output>
      <div
        className="grid-wrapper grid-skeleton"
        aria-hidden="true"
        style={autoHeight ? { flex: "0 1 auto" } : undefined}
      >
        <div className="grid-table-container">
          <table className="grid-table fixed-layout" style={{ width: "100%", minWidth: tableWidth }}>
            <colgroup>
              {showCheckboxes && <col style={{ width: 50 }} />}
              {columns.map((column) => (
                <col key={column.field} style={{ width: column.width || 120 }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {showCheckboxes && <th className="grid-check-cell" />}
                {columns.map((column) => (
                  <th key={column.field} className={`grid-header-cell${alignClass(column)}`}>
                    <Bar width="56%" />
                  </th>
                ))}
              </tr>
              {headerSearch && (
                <tr className="header-search-row">
                  {showCheckboxes && <th className="header-search-cell grid-check-cell" />}
                  {columns.map((column) => (
                    <th key={column.field} className="header-search-cell">
                      <span className="skeleton-field" />
                    </th>
                  ))}
                </tr>
              )}
            </thead>
            <tbody>
              {Array.from({ length: rowCount }, (_, rowIndex) => (
                <tr key={rowIndex} className="grid-row">
                  {showCheckboxes && <td className="grid-cell grid-check-cell" />}
                  {columns.map((column, cellIndex) => (
                    <td key={column.field} className={`grid-cell${alignClass(column)}`}>
                      <Bar
                        width={`${BAR_WIDTHS[(rowIndex * 3 + cellIndex * 5) % BAR_WIDTHS.length]}%`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {hasFoot && (
          <div className="grid-fixed-footer">
            <div className="grid-records-info-bar">
              <Bar width="96px" />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
