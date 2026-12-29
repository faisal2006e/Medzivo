import { useEffect, useState } from "react"

/** Whether a CSS media query matches, followed as it changes (a tablet turned, a mouse plugged in). */
export const useMediaQuery = (query: string): boolean => {
  const read = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query)
      : null
  const [matches, setMatches] = useState(() => read()?.matches ?? false)
  useEffect(() => {
    const media = read()
    if (!media?.addEventListener) return
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])
  return matches
}
