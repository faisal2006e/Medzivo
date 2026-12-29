import type { Column } from "../types/grid"

/*
 * Whether a row has a menu, and where its "More" button stands: at the end of
 * the first column that holds data.
 */

/** The entries a row menu can have, as the grid's props name them. */
interface RowActions {
  hideDefaultContextMenuItems?: boolean
  onViewAction?: unknown
  onEditAction?: unknown
  onDeleteAction?: unknown
  onSendInviteAction?: unknown
  customContextMenuItems?: unknown[]
}

/** A menu with no entries is no menu. */
export const hasRowActions = (actions: RowActions): boolean =>
  (!actions.hideDefaultContextMenuItems &&
    Boolean(
      actions.onViewAction ||
        actions.onEditAction ||
        actions.onDeleteAction ||
        actions.onSendInviteAction,
    )) ||
  (actions.customContextMenuItems?.length ?? 0) > 0

/**
 * A menu that only opens the row. Under a finger a tap does that already, so there it gets no button; what
 * a menu has beside it would otherwise be known only to those who rest a finger on the row.
 */
export const onlyOpensRow = (actions: RowActions): boolean =>
  Boolean(!actions.hideDefaultContextMenuItems && actions.onViewAction) &&
  !hasRowActions({ ...actions, onViewAction: undefined })

/** Of the columns drawn, the one whose cells carry the button. */
export const menuColumn = <T extends Pick<Column, "field" | "dataType">>(
  drawnColumns: T[],
): string | undefined =>
  (drawnColumns.find((column) => column.dataType !== "actions") ?? drawnColumns[0])?.field
