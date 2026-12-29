/*
 * A finger resting on a row or a heading: the way to its menu where there is no
 * right mouse button. Android sends a `contextmenu` event of its own for this;
 * an iPhone or an iPad sends nothing, so the wait is counted here for both.
 */

/** How long the finger rests, and how far it may stray meanwhile. */
const HOLD_MS = 500
export const STRAY_PX = 10
/** How long after the finger lifts the click it caused can still arrive. */
const LATE_CLICK_MS = 400

const fingerMenus = new WeakSet<Event>()

/**
 * Whether a finger made the browser send this `contextmenu` event. Chrome says so
 * on the event itself, Firefox and Safari do not: there it is one that arrived
 * during a press watched below.
 */
export const isFingerMenu = (e: MouseEvent): boolean =>
  (e as PointerEvent).pointerType === "touch" || fingerMenus.has(e)

/** A device without a mouse. Not every browser says on a click what made it. */
export const onlyFingers = (): boolean =>
  typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches

/**
 * Call it on `pointerdown`. `onHold` runs once if the finger stays where it is;
 * lifting it, moving it, scrolling and a second finger all end the wait. Once
 * the press has been answered, the click it ends in goes nowhere, so the menu
 * stays open and the record under the finger is not opened as well.
 *
 * A mouse or a pen is left alone. Returns a function that calls the wait off.
 */
export function watchLongPress(
  down: PointerEvent,
  onHold: (x: number, y: number) => void,
): () => void {
  if (down.pointerType !== "touch") return () => {}

  const { clientX: x, clientY: y } = down
  const listeners = new AbortController()
  let answered = false

  const stop = () => {
    clearTimeout(timer)
    listeners.abort()
  }
  const answer = () => {
    if (answered) return
    answered = true
    onHold(x, y)
  }
  const timer = setTimeout(answer, HOLD_MS)

  /** Runs before the page's own listeners. */
  const listen = <K extends keyof WindowEventMap>(type: K, run: (e: WindowEventMap[K]) => void) =>
    window.addEventListener(type, run, { capture: true, signal: listeners.signal })

  listen("pointermove", (e) => {
    if (!answered && Math.hypot(e.clientX - x, e.clientY - y) > STRAY_PX) stop()
  })
  listen("scroll", (e) => {
    if (!answered && (e.target as Node).contains(down.target as Node)) stop()
  })
  listen("pointerup", (e) => {
    // A busy page can be late with the timer: what counts is how long the finger was down.
    if (e.timeStamp - down.timeStamp >= HOLD_MS) answer()
    if (answered) setTimeout(stop, LATE_CLICK_MS)
    else stop()
  })
  listen("pointercancel", () => {
    if (answered) setTimeout(stop, LATE_CLICK_MS)
    else stop()
  })
  // A second finger, or the next touch.
  listen("pointerdown", (e) => {
    if (e !== down) stop()
  })
  listen("contextmenu", (e) => {
    // The browser noticed first: its event opens the menu.
    if (!answered) {
      fingerMenus.add(e)
      return stop()
    }
    e.preventDefault()
    e.stopImmediatePropagation()
  })
  listen("click", (e) => {
    if (!answered) return
    e.preventDefault()
    e.stopImmediatePropagation()
    stop()
  })

  return stop
}
