/**
 * Column definition helpers.
 *
 * Split out of BackOffice-Web's 42KB `gridUtils.ts`, which had accumulated
 * column helpers, cell renderers, export formats, a data-fetching hook and
 * generic utilities in one file. Splitting it is part of the port (see
 * docs/10-grid-and-export.md § Port plan, step 3) — nothing here is rewritten,
 * only relocated to the package that owns the concern.
 */
import type { Column } from '../types/grid';

export type { Column };

export interface GridColDef {
  field: string
  headerName: string
  width?: number
  type?: "string" | "number" | "date" | "datetime" | "time" | "boolean" | "actions"
  cellRenderer?: (value: any, row?: any) => React.ReactNode | string
  visible?: boolean
  sortable?: boolean
  filterable?: boolean
  editable?: boolean
  // Transform search value before sending to API (e.g., convert "Active" to "1")
  searchValueTransformer?: (searchValue: string) => string
  // The footer aggregate, for a column the name-based guess gets wrong (see Column.defaultAggregate).
  defaultAggregate?: Column["defaultAggregate"]
}


export const convertToGridColumns = (colDefs: GridColDef[]): Column[] => {
  return colDefs.map((colDef) => ({
    field: colDef.field,
    headerName: colDef.headerName,
    width: colDef.width || 150,
    sortable: colDef.sortable !== false,
    filterable: colDef.filterable !== false,
    dataType: mapDataType(colDef.type),
    cellRenderer: colDef.cellRenderer,
    visible: colDef.visible !== false,
    searchValueTransformer: colDef.searchValueTransformer,
    ...(colDef.defaultAggregate ? { defaultAggregate: colDef.defaultAggregate } : {}),
  }))
}

/**
 * Map data types to custom grid data types
 */
const mapDataType = (
  type?: string
): "string" | "number" | "date" | "datetime" | "time" | "boolean" => {
  switch (type) {
    case "number":
      return "number"
    case "date":
      return "date"
    case "datetime":
      return "datetime"
    case "time":
      return "time"
    case "boolean":
      return "boolean"
    default:
      return "string"
  }
}

/**
 * Generic hook for fetching grid data
 */
