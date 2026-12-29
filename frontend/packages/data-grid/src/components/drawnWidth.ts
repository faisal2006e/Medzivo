import { useCallback } from "react"
import { gridFormat } from "../adapters/format"
import { useMediaQuery } from "../hooks/useMediaQuery"
import type { Column } from "../types/grid"

/*
 * How wide a column is drawn. That is the width the person or the screen gave it,
 * and what the grid itself has put into the column, so that neither the "More"
 * button nor a chosen day is at the expense of the words. Only the drawn width:
 * the saved one is the person's own.
 */

/** What the "More" button takes from its cell, in px (`.has-menu-button`, Grid.css). */
const MENU_ROOM = 20
/** And one as large as a finger (Grid.css, "Under a finger"). */
const TOUCH_MENU_ROOM = 28

/** The stylesheet's condition for a 16px search box (Grid.css, "Under a finger"). */
const BIG_FIELDS = "(max-width: 640px), (pointer: coarse)"
/** A phone: a column that says how it is drawn there (`phoneWidth`) is. */
const PHONE = "(max-width: 640px)"
/** Where the calendar button is as wide as a finger (the app's DateField, Grid.css). */
const BIG_BUTTON = "(pointer: coarse)"
/** In such a box: a figure, and all that is not the date (cell, border, calendar button). */
const FIGURE = 9
const DATE_BOX_EDGES = 44
const BIG_BUTTON_EXTRA = 12

/** Columns a little too wide for the table: how much too wide, and how much a column of words may give. */
const LITTLE = 0.05
const GIVES = 0.12
const WORDS_FROM = 140

/**
 * A table that is only a few pixels too wide for its frame would scroll sideways for nothing. The
 * columns of words give those pixels, the widest the most; figures, dates and codes keep theirs.
 * Anything more than a little is left as it is, and scrolls.
 */
export const spareALittle = (
  columns: Pick<Column, "dataType">[],
  widths: number[],
  available: number,
): number[] => {
  const over = widths.reduce((sum, width) => sum + width, 0) - available
  if (over <= 0 || over > available * LITTLE) return widths
  const gives = widths.map((width, i) =>
    (columns[i].dataType ?? "string") === "string" && width >= WORDS_FROM ? width * GIVES : 0,
  )
  const most = gives.reduce((sum, give) => sum + give, 0)
  if (most < over) return widths
  let left = over
  return widths.map((width, i) => {
    const part = Math.min(left, Math.ceil((gives[i] * over) / most))
    left -= part
    return width - part
  })
}

type WidthOf = (
  column: Pick<Column, "width" | "phoneWidth" | "dataType" | "filterable">,
  options?: { hasMenuButton?: boolean; unset?: number },
) => number

export const useDrawnWidth = ({
  hasRowMenu,
  onlyOpens = false,
  headerSearch,
}: {
  hasRowMenu: boolean
  /** The menu says nothing a tap does not do (rowMenu.ts). */
  onlyOpens?: boolean
  headerSearch: boolean
}): WidthOf => {
  const canHover = useMediaQuery("(hover: hover)")
  const hasBigFields = useMediaQuery(BIG_FIELDS)
  const hasBigButton = useMediaQuery(BIG_BUTTON)
  const isPhone = useMediaQuery(PHONE)
  const menuRoom = !hasRowMenu ? 0 : canHover ? MENU_ROOM : onlyOpens ? 0 : TOUCH_MENU_ROOM
  // As long as a day is in the clinic's own format.
  const dateWidth =
    headerSearch && hasBigFields
      ? gridFormat().date("2026-12-28").length * FIGURE +
        DATE_BOX_EDGES +
        (hasBigButton ? BIG_BUTTON_EXTRA : 0)
      : 0

  return useCallback(
    (column, { hasMenuButton = false, unset = 95 } = {}) => {
      const isSearchedByDay =
        column.filterable && (column.dataType === "date" || column.dataType === "datetime")
      return (
        Math.max((isPhone && column.phoneWidth) || column.width || unset, isSearchedByDay ? dateWidth : 0) +
        (hasMenuButton ? menuRoom : 0)
      )
    },
    [menuRoom, dateWidth, isPhone],
  )
}
