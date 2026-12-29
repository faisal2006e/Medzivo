import React, { useLayoutEffect, useRef } from "react"
import { Check } from "lucide-react"
import { GridPortal } from "./GridPortal"

/*
 * The one menu surface of the grid: the row menu, the column menu and the
 * totals menu are all this. It keeps itself inside the window, and it is a real
 * menu to the keyboard: arrows, Home and End move, Escape and Tab close, and
 * focus goes back to the row or heading it was opened from. It is drawn on
 * <body> (GridPortal), wherever in the table it is written.
 */

/** Icon props every grid menu uses: one line weight, one size. */
export const MENU_ICON = { size: 15, strokeWidth: 1.5, absoluteStrokeWidth: true, "aria-hidden": true } as const

const EDGE_GAP = 8

/** Where a menu hangs from its button: under it, from its first corner. */
export const hangFrom = (button: Element): { x: number; y: number; yAbove: number } => {
  const box = button.getBoundingClientRect()
  const rightToLeft = getComputedStyle(button).direction === "rtl"
  return { x: rightToLeft ? box.right : box.left, y: box.bottom + 2, yAbove: box.top - 2 }
}

const menuItems = (root: HTMLElement): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')).filter(
    (el) => !el.closest("[hidden]"),
  )

export interface GridMenuProps {
  /** What the menu acts on, for assistive technology. */
  label: string
  /** Where it was asked for, in window coordinates: its first corner stands here. */
  x: number
  y: number
  /** Where its foot stands instead when there is no room below: the top of the button it hangs from. */
  yAbove?: number
  onClose: () => void
  className?: string
  /** Open above the point: the totals row sits at the foot of the window. */
  above?: boolean
  /** Opened from the keyboard: the first item takes the focus, not just the menu. */
  focusFirst?: boolean
  /** Lay a sheet over the page: a click outside closes the menu and does nothing else. */
  scrim?: boolean
  children: React.ReactNode
}

export const GridMenu: React.FC<GridMenuProps> = ({
  label,
  x,
  y,
  yAbove = y,
  onClose,
  className = "",
  above = false,
  focusFirst = false,
  scrim = false,
  children,
}) => {
  const ref = useRef<HTMLDivElement>(null)

  // Placed after every render: a menu may change its entries while it is open.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const wantedTop = above || y + height > window.innerHeight - EDGE_GAP ? yAbove - height : y
    // On a right-to-left page a menu opens towards the left.
    const wantedLeft = getComputedStyle(el).direction === "rtl" ? x - width : x
    const furthest = window.innerWidth - width - EDGE_GAP
    el.style.top = `${Math.max(EDGE_GAP, wantedTop)}px`
    el.style.left = `${Math.max(EDGE_GAP, Math.min(wantedLeft, furthest))}px`
  })

  // A layout effect, so that its clean-up hands the focus back before whatever
  // the chosen item opened (a dialog, say) takes it.
  useLayoutEffect(() => {
    const el = ref.current
    const opener = document.activeElement as HTMLElement | null
    if (!el) return
    ;(focusFirst ? (menuItems(el)[0] ?? el) : el).focus({ preventScroll: true })
    return () => {
      if (el.contains(document.activeElement) && opener?.isConnected) {
        opener.focus({ preventScroll: true })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!ref.current) return
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key === "Tab") {
      onClose()
      return
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const items = menuItems(ref.current)
    if (items.length === 0) return
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : e.key === "ArrowDown"
            ? (at + 1) % items.length
            : at <= 0
              ? items.length - 1
              : at - 1
    items[next].focus()
  }

  return (
    <GridPortal>
      {/* A right-click closes the menu too, and is not prevented: the browser's
          own menu is the expected answer to that second right-click. */}
      {scrim && (
        <div
          className="grid-menu-scrim"
          // Keeps the focus in the menu, which hands it back as it closes.
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClose}
          onContextMenu={onClose}
        />
      )}
      <div
        ref={ref}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        className={`grid-menu ${className}`}
        style={{ left: x, top: y }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {children}
      </div>
    </GridPortal>
  )
}

export interface GridMenuItemProps {
  icon?: React.ReactNode
  onSelect: () => void
  children: React.ReactNode
  /** Right-aligned: a shortcut, or the current choice. */
  hint?: React.ReactNode
  danger?: boolean
  /** Set for one of a set of choices: draws a tick when it is the chosen one. */
  checked?: boolean
  /** The host's own colours for its item. */
  color?: string
  hoverColor?: string
  className?: string
  iconClassName?: string
}

export const GridMenuItem: React.FC<GridMenuItemProps> = ({
  icon,
  onSelect,
  children,
  hint,
  danger = false,
  checked,
  color,
  hoverColor,
  className = "",
  iconClassName = "",
}) => (
  <button
    type="button"
    role={checked === undefined ? "menuitem" : "menuitemradio"}
    aria-checked={checked}
    tabIndex={-1}
    className={`grid-menu-item${danger ? " is-danger" : ""} ${className}`}
    style={
      color || hoverColor
        ? ({ color, "--dg-item-hover": hoverColor } as React.CSSProperties)
        : undefined
    }
    onClick={onSelect}
  >
    {(icon !== undefined || checked !== undefined) && (
      <span className={`grid-menu-icon ${iconClassName}`}>
        {checked === undefined ? icon : checked ? <Check {...MENU_ICON} /> : null}
      </span>
    )}
    <span className="grid-menu-text">{children}</span>
    {hint !== undefined && hint !== "" && <span className="grid-menu-hint">{hint}</span>}
  </button>
)

export const GridMenuDivider: React.FC = () => <hr className="grid-menu-divider" />
