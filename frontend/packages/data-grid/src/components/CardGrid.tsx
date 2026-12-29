import React, { useCallback, useRef, useEffect } from "react"

interface CardGridProps {
  data: Record<string, unknown>[]
  cardRenderer: (row: Record<string, unknown>, index: number) => React.ReactNode
  emptyMessage?: string
  loading?: boolean
  infiniteScroll?: boolean
  onLoadMore?: () => void
  hasMoreData?: boolean
  loadingMore?: boolean
}

const CardGrid: React.FC<CardGridProps> = ({
  data,
  cardRenderer,
  emptyMessage = "No records found",
  loading = false,
  infiniteScroll = false,
  onLoadMore,
  hasMoreData = false,
  loadingMore = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const autoLoadAttemptedRef = useRef<number>(0)

  const handleScroll = useCallback(() => {
    if (!infiniteScroll || !onLoadMore || loadingMore || !hasMoreData) return

    const container = containerRef.current
    if (!container) return

    const { scrollTop, scrollHeight, clientHeight } = container
    const distanceFromBottom = scrollHeight - scrollTop - clientHeight

    if (distanceFromBottom < 150) {
      onLoadMore()
    }
  }, [infiniteScroll, onLoadMore, loadingMore, hasMoreData])

  useEffect(() => {
    if (!infiniteScroll || !onLoadMore || loadingMore || !hasMoreData) return

    const container = containerRef.current
    if (!container) return

    if (autoLoadAttemptedRef.current === data.length) return

    const checkAndLoadMore = () => {
      const { scrollHeight, clientHeight } = container
      if (scrollHeight <= clientHeight + 20 && hasMoreData && !loadingMore) {
        autoLoadAttemptedRef.current = data.length
        onLoadMore()
      }
    }

    const timeoutId = setTimeout(checkAndLoadMore, 300)
    return () => clearTimeout(timeoutId)
  }, [infiniteScroll, onLoadMore, loadingMore, hasMoreData, data.length])

  if (!loading && data.length === 0) {
    return (
      <div className="medicore-grid grid-empty-state-content">
        <p className="grid-empty-message">{emptyMessage}</p>
      </div>
    )
  }

  return (
    <div
      ref={containerRef}
      className="medicore-grid grid-cards"
      onScroll={handleScroll}
    >
      <div className="grid-cards-list">
        {data.map((row, index) => (
          <React.Fragment key={index}>
            {cardRenderer(row, index)}
          </React.Fragment>
        ))}
      </div>

      {(infiniteScroll ? loadingMore : loading) && (
        <output className="grid-cards-note">Loading…</output>
      )}
    </div>
  )
}

export default CardGrid
