/**
 * Client-side data fetching for a non-server-side grid.
 *
 * Relocated from `gridUtils.ts`. Uses `fetch` directly, as it did in
 * BackOffice — it predates the adapter layer and is only used by grids that are
 * not server-driven. New screens use ServerGrid with `serverSide`, which routes
 * through the HTTP adapter.
 */
import React from 'react';
import { safeErrorSummary } from '../i18n/gridText';

export interface StandardApiResponse<T> {
  success: boolean
  description?: string
  message?: string
  errors?: any
  data:
    | {
        totalRecords?: number
        recordsFiltered?: number
        pageSize?: number
        currentPage?: number
        records: T[]
      }
    | T[] // Support both nested and direct array responses
}

/**
 * Hook return type for useGridData
 */
export interface UseGridDataReturn<T> {
  data: T[]
  loading: boolean
  error: string | null
  totalRecords: number
  refetch: () => void
}

/**
 * Client-side fetch for a grid that is not server-driven.
 *
 * Refetches whenever `apiUrl` or any of `deps` changes, and exposes `refetch`
 * for an explicit reload after a mutation.
 */
export const useGridData = <T>(
  apiUrl: string,
  deps: any[] = []
): UseGridDataReturn<T> => {
  const [data, setData] = React.useState<T[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [totalRecords, setTotalRecords] = React.useState(0)

  const fetchData = React.useCallback(async () => {
    if (!apiUrl) {
      setLoading(false)
      return
    }

    try {
      setLoading(true)
      setError(null)

      const response = await fetch(apiUrl, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          // Add authorization header if needed
          // 'Authorization': `Bearer ${getToken()}`,
        },
      })

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`)
      }

      const apiResponse: StandardApiResponse<T> = await response.json()

      // Handle different response formats
      let records: T[] = []
      let total = 0

      if (Array.isArray(apiResponse)) {
        // Direct array response
        records = apiResponse
        total = apiResponse.length
      } else if (apiResponse.success !== undefined) {
        // Standard API response format
        if (apiResponse.success && apiResponse.data) {
          if (Array.isArray(apiResponse.data)) {
            records = apiResponse.data
            total = apiResponse.data.length
          } else if (apiResponse.data.records) {
            records = apiResponse.data.records
            total =
              apiResponse.data.totalRecords || apiResponse.data.records.length
          }
        } else {
          throw new Error(
            apiResponse.description ||
              apiResponse.message ||
              "Failed to fetch data"
          )
        }
      } else if (apiResponse.data) {
        // Simple data wrapper
        if (Array.isArray(apiResponse.data)) {
          records = apiResponse.data
          total = apiResponse.data.length
        } else if (apiResponse.data.records) {
          records = apiResponse.data.records
          total =
            apiResponse.data.totalRecords || apiResponse.data.records.length
        }
      } else {
        throw new Error("Invalid API response format")
      }

      setData(records)
      setTotalRecords(total)
    } catch (err) {
      console.error("Error fetching data:", safeErrorSummary(err))
      setError(
        err instanceof Error
          ? err.message
          : "An error occurred while fetching data"
      )
      setData([])
      setTotalRecords(0)
    } finally {
      setLoading(false)
    }
  }, [apiUrl])

  React.useEffect(() => {
    fetchData()
  }, [fetchData, ...deps])

  return {
    data,
    loading,
    error,
    totalRecords,
    refetch: fetchData,
  }
}
