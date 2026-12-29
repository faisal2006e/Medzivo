/**
 * Cell renderers and common column presets.
 *
 * Relocated verbatim from `gridUtils.ts`. These belong to the grid, not to the
 * export stack — an export renders values through the same renderers, but it
 * does not own them.
 */
import React from "react"
import type { GridColDef } from "./columns"
import { gridFormat } from "../adapters/format"

export const cellRenderers = {
  // Boolean renderer — the word, as the grid itself writes a boolean column.
  // A "No" is an answer, not a fault, so it is only quieter, not red.
  boolean: (value: any): React.ReactNode => {
    const isTrue = value === 1 || value === true || value === "true"
    return React.createElement(
      "span",
      { style: { color: isTrue ? "var(--color-ink)" : "var(--color-graphite-500)" } },
      isTrue ? "Yes" : "No",
    )
  },

  // Plain-text boolean renderer — kept for exports/PDF where ReactNode isn't rendered
  booleanText: (value: any): string => {
    if (value === null || value === undefined) return ""
    return value === 1 || value === true || value === "true" ? "Yes" : "No"
  },

  booleanIcon: (value: any): string => {
    if (value === null || value === undefined) return ""
    return value === 1 || value === true || value === "true" ? "✓" : "✗"
  },

  /**
   * A status, which is not always a flag.
   *
   * This used to read every value as a boolean and answer "Active" or
   * "Inactive". That is right for a column holding 1/0, and wrong for one
   * holding a word: it labelled every `"active"` record Inactive — because
   * the string `"active"` is not `true` — and flattened `"submitted"` and
   * `"enrolled"` into the same wrong answer. A status with five states cannot
   * be rendered by a question with two.
   */
  status: (value: any): string => {
    if (value === null || value === undefined || value === "") return ""

    if (value === true || value === 1 || value === "true") return "Active"
    if (value === false || value === 0 || value === "false") return "Inactive"

    // Anything else is its own label. `past_due` reads as "Past due".
    const text = String(value).replace(/_/g, " ")
    return text.charAt(0).toUpperCase() + text.slice(1)
  },

  // Numeric renderers
  // The host's currency when it has one — a clinic in Karachi does not sell in dollars.
  currency: (value: number): string => {
    const format = gridFormat()
    const amount = value === null || value === undefined || isNaN(value) ? 0 : value
    if (format.money) return format.money(amount)
    return `$${format.number(amount, { decimals: 2 })}`
  },

  percentage: (value: number): string => {
    if (value === null || value === undefined || isNaN(value)) return "0%"
    return `${value.toFixed(2)}%`
  },

  number: (value: number): string => {
    if (value === null || value === undefined || isNaN(value)) return "0"
    return gridFormat().number(value)
  },

  // Date renderers
  date: (value: string | Date): string => {
    if (!value) return ""
    try {
      const date = new Date(value)
      if (isNaN(date.getTime())) return ""
      return gridFormat().date(value)
    } catch {
      return ""
    }
  },

  datetime: (value: string | Date): string => {
    if (!value) return ""
    try {
      const date = new Date(value)
      if (isNaN(date.getTime())) return ""
      return gridFormat().dateTime(value)
    } catch {
      return ""
    }
  },

  time: (value: string): string => {
    if (!value) return ""
    // Handle both full datetime and time-only strings
    try {
      if (value.includes("T") || value.includes(" ")) {
        return gridFormat().time(value)
      }
      return value // Already in time format
    } catch {
      return value
    }
  },

  // Text renderers
  truncatedText:
    (maxLength: number) =>
    (value: string): string => {
      if (!value) return ""
      return value.length > maxLength
        ? `${value.substring(0, maxLength)}...`
        : value
    },

  upperCase: (value: string): string => {
    return value ? value.toUpperCase() : ""
  },

  lowerCase: (value: string): string => {
    return value ? value.toLowerCase() : ""
  },

  capitalize: (value: string): string => {
    if (!value) return ""
    return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase()
  },

  // Email renderer
  email: (value: string): React.ReactNode => {
    if (!value) return ""
    return React.createElement(
      "a",
      {
        href: `mailto:${value}`,
        style: { color: "var(--color-pen-600)", textDecoration: "none" },
      },
      value,
    )
  },

  // Phone renderer
  phone: (value: string): string => {
    if (!value) return ""
    // Format US phone numbers (adjust regex for your needs)
    const cleaned = value.replace(/\D/g, "")
    if (cleaned.length === 10) {
      return `(${cleaned.slice(0, 3)}) ${cleaned.slice(3, 6)}-${cleaned.slice(6)}`
    }
    return value
  },

  // URL renderer
  url: (value: string): React.ReactNode => {
    if (!value) return ""
    const url = value.startsWith("http") ? value : `https://${value}`
    return React.createElement(
      "a",
      {
        href: url,
        target: "_blank",
        rel: "noopener noreferrer",
        style: { color: "var(--color-pen-600)", textDecoration: "none" },
      },
      value,
    )
  },

  // Quantity renderer — a plain figure: red below zero, grey at zero.
  quantityChip: (value: any): React.ReactNode => {
    const num = Number(value ?? 0)
    const color =
      num > 0
        ? "var(--color-ink)"
        : num < 0
          ? "var(--color-strike-700)"
          : "var(--color-graphite-500)"
    return React.createElement("span", { style: { color } }, gridFormat().number(num))
  },

  // Badge renderer for tags/categories
  badge: (value: string, color?: string): React.ReactNode => {
    if (!value) return ""
    return React.createElement(
      "span",
      {
        style: {
          padding: "2px 6px",
          borderRadius: "var(--radius-sm)",
          backgroundColor: color || "var(--color-pen-50)",
          color: "var(--color-pen-700)",
          fontSize: "12px",
          fontWeight: "500",
        },
      },
      value,
    )
  },
}

/**
 * Pre-defined column configurations for common fields
 */
export const commonColumns = {
  id: (field = "id", headerName = "ID"): GridColDef => ({
    field,
    headerName,
    width: 100,
    type: "number",
    sortable: true,
    filterable: true,
  }),

  name: (field = "name", headerName = "Name"): GridColDef => ({
    field,
    headerName,
    width: 200,
    type: "string",
    sortable: true,
    filterable: true,
  }),

  email: (field = "email", headerName = "Email"): GridColDef => ({
    field,
    headerName,
    width: 250,
    type: "string",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.email,
  }),

  phone: (field = "phone", headerName = "Phone"): GridColDef => ({
    field,
    headerName,
    width: 150,
    type: "string",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.phone,
  }),

  status: (field = "status", headerName = "Status"): GridColDef => ({
    field,
    headerName,
    width: 120,
    type: "boolean",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.status,
  }),

  dateCreated: (
    field = "dateCreated",
    headerName = "Created Date",
  ): GridColDef => ({
    field,
    headerName,
    width: 150,
    type: "datetime",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.date,
  }),

  dateModified: (
    field = "dateModified",
    headerName = "Modified Date",
  ): GridColDef => ({
    field,
    headerName,
    width: 150,
    type: "datetime",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.date,
  }),

  currency: (field: string, headerName: string): GridColDef => ({
    field,
    headerName,
    width: 120,
    type: "number",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.currency,
  }),

  percentage: (field: string, headerName: string): GridColDef => ({
    field,
    headerName,
    width: 100,
    type: "number",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.percentage,
  }),

  truncatedText: (
    field: string,
    headerName: string,
    maxLength = 30,
  ): GridColDef => ({
    field,
    headerName,
    width: 200,
    type: "string",
    sortable: true,
    filterable: true,
    cellRenderer: cellRenderers.truncatedText(maxLength),
  }),
}

/**
 * Helper function for building query parameters
 */
