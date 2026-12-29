import React, { createContext, useContext, useState, useCallback, useRef } from "react"
import { CircleCheck, TriangleAlert, X } from "lucide-react"
import { ActionButton, Glyph, Spinner } from "./controls"
import { describeError } from "./errors"
import { useHostMessages } from "./useHostMessages"
import { FETCHING, NOTHING_TO_EXPORT, doneText, failedText, makingText, type ExportType } from "./words"

// Types for export notification
export type ExportStatus = "idle" | "fetching" | "generating" | "complete" | "error"
export type { ExportType } from "./words"

interface ExportNotification {
  id: string
  type: ExportType
  status: ExportStatus
  message: string
  recordCount?: number
  error?: string
  onCancel?: () => void
}

interface ExportNotificationContextType {
  notifications: ExportNotification[]
  startExport: (type: ExportType, onCancel?: () => void) => string
  updateExport: (id: string, status: ExportStatus, message?: string, recordCount?: number) => void
  /** `message` replaces the usual "Excel file downloaded with 48 records." */
  completeExport: (id: string, recordCount: number, message?: string) => void
  failExport: (id: string, error: string) => void
  removeNotification: (id: string) => void
}

const ExportNotificationContext = createContext<ExportNotificationContextType | null>(null)

/**
 * One message: a white box, a mark in the colour of what happened, a sentence.
 * It looks like the app's own messages (apps/web/src/components/ui/toast.tsx).
 */
const NotificationItem: React.FC<{
  notification: ExportNotification
  onRemove: (id: string) => void
}> = ({ notification, onRemove }) => {
  const { id, status, message, error, onCancel } = notification

  const isInProgress = status === "fetching" || status === "generating"
  const isComplete = status === "complete"
  const isError = status === "error"

  // Auto-dismiss successful notifications after 4 seconds
  React.useEffect(() => {
    if (isComplete) {
      const timer = setTimeout(() => {
        onRemove(id)
      }, 4000)
      return () => clearTimeout(timer)
    }
  }, [isComplete, id, onRemove])

  // Auto-dismiss error notifications after 6 seconds
  React.useEffect(() => {
    if (isError) {
      const timer = setTimeout(() => {
        onRemove(id)
      }, 6000)
      return () => clearTimeout(timer)
    }
  }, [isError, id, onRemove])

  return (
    <div className="animate-rise pointer-events-auto flex items-start gap-2.5 rounded-lg border border-rule bg-surface px-3.5 py-3 text-start text-sm text-ink shadow-lg">
      {isInProgress && <Spinner className="mt-0.5 text-graphite-500" />}
      {isComplete && <Glyph icon={CircleCheck} className="mt-0.5 text-mark-600" />}
      {isError && <Glyph icon={TriangleAlert} className="mt-0.5 text-strike-600" />}

      <span className="min-w-0 flex-1 break-words">{error || message}</span>

      {/* Cancel button (only for in-progress) */}
      {isInProgress && onCancel && (
        <ActionButton
          variant="quiet"
          size="text"
          onClick={() => {
            onCancel()
            onRemove(id)
          }}
        >
          Cancel
        </ActionButton>
      )}

      <button
        type="button"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={() => onRemove(id)}
        className="-me-1 -mt-0.5 grid size-6 shrink-0 place-items-center rounded text-graphite-500 hover:bg-graphite-100 hover:text-ink pointer-coarse:-my-2.5 pointer-coarse:-me-2 pointer-coarse:size-10"
      >
        <Glyph icon={X} size={14} />
      </button>
    </div>
  )
}

// Provider component
export const ExportNotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [notifications, setNotifications] = useState<ExportNotification[]>([])
  const idCounter = useRef(0)
  const hostMessages = useHostMessages(notifications.length > 0)

  const startExport = useCallback((type: ExportType, onCancel?: () => void): string => {
    const id = `export-${Date.now()}-${idCounter.current++}`
    const newNotification: ExportNotification = {
      id,
      type,
      status: "fetching",
      message: FETCHING,
      onCancel,
    }
    setNotifications(prev => [...prev, newNotification])
    return id
  }, [])

  const updateExport = useCallback((id: string, status: ExportStatus, message?: string, recordCount?: number) => {
    setNotifications(prev =>
      prev.map(n =>
        n.id === id
          ? { ...n, status, message: message || n.message, recordCount: recordCount ?? n.recordCount }
          : n
      )
    )
  }, [])

  const completeExport = useCallback((id: string, recordCount: number, message?: string) => {
    setNotifications(prev =>
      prev.map(n =>
        n.id === id
          ? { ...n, status: "complete", message: message ?? doneText(n.type, recordCount), recordCount }
          : n
      )
    )
  }, [])

  const failExport = useCallback((id: string, error: string) => {
    setNotifications(prev =>
      prev.map(n =>
        n.id === id
          ? { ...n, status: "error", error }
          : n
      )
    )
  }, [])

  const removeNotification = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id))
  }, [])

  return (
    <ExportNotificationContext.Provider
      value={{
        notifications,
        startExport,
        updateExport,
        completeExport,
        failExport,
        removeNotification,
      }}
    >
      {children}

      {/*
        The corner the app's own messages use, on top of those that are there and
        above the export dialog. Always there, empty or not: a screen reader reads
        out only what changes inside a region it already knows. On a phone it
        stands clear of the dialog's buttons.
      */}
      <div
        aria-live="polite"
        style={{ "--host-messages": `${hostMessages}px` } as React.CSSProperties}
        className="pointer-events-none fixed end-4 bottom-[max(1rem,var(--host-messages))] z-[60] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 max-sm:bottom-[max(5rem,var(--host-messages))]"
      >
        {notifications.map(notification => (
          <NotificationItem
            key={notification.id}
            notification={notification}
            onRemove={removeNotification}
          />
        ))}
      </div>
    </ExportNotificationContext.Provider>
  )
}

// Hook to use export notifications
export const useExportNotification = () => {
  const context = useContext(ExportNotificationContext)
  if (!context) {
    throw new Error("useExportNotification must be used within an ExportNotificationProvider")
  }
  return context
}

// Utility hook for common export workflow
export const useExportWithNotification = () => {
  const { startExport, updateExport, completeExport, failExport } = useExportNotification()

  const executeExport = useCallback(async <T,>(
    type: ExportType,
    fetchData: () => Promise<T[]>,
    exportFn: (data: T[]) => void,
    options?: { onCancel?: () => void }
  ): Promise<boolean> => {
    const id = startExport(type, options?.onCancel)

    try {
      // Fetch data
      updateExport(id, "fetching", FETCHING)
      const data = await fetchData()

      if (data.length === 0) {
        failExport(id, NOTHING_TO_EXPORT)
        return false
      }

      // Generate file
      updateExport(id, "generating", makingText(type), data.length)

      // Small delay to show the generating state
      await new Promise(resolve => setTimeout(resolve, 100))

      exportFn(data)

      completeExport(id, data.length)
      return true
    } catch (error) {
      console.error(`Export ${type} error:`, describeError(error))
      failExport(id, failedText(type, error))
      return false
    }
  }, [startExport, updateExport, completeExport, failExport])

  return { executeExport }
}

export default ExportNotificationProvider
