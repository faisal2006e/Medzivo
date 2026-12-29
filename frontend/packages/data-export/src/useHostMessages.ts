import { useLayoutEffect, useState } from "react"

/** The app's own messages, by the mark each of them carries (PORTING.md, "Messages"). */
const HOST_MESSAGE = "[data-toast]"
const GAP = 8

/**
 * How much of the window's foot the app's own messages take, in px, gap included.
 * They stand in the same corner, and neither knows of the other: an export that
 * runs while something is saved would lie on top of the news about it.
 */
export function useHostMessages(isWatching: boolean): number {
  const [taken, setTaken] = useState(0)

  useLayoutEffect(() => {
    if (!isWatching) return
    const measure = () => {
      // The box around them stands still while a message rises into place.
      const box = document.querySelector(HOST_MESSAGE)?.parentElement
      setTaken(box ? Math.round(window.innerHeight - box.getBoundingClientRect().top + GAP) : 0)
    }
    measure()
    const comingAndGoing = new MutationObserver(measure)
    comingAndGoing.observe(document.body, { childList: true, subtree: true })
    window.addEventListener("resize", measure)
    return () => {
      comingAndGoing.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [isWatching])

  return isWatching ? taken : 0
}
