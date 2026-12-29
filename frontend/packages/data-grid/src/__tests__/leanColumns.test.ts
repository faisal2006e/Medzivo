import { describe, it, expect } from "vitest"
import { buildRequestedColumns } from "../request/leanColumns"

type TestColumn = Parameters<typeof buildRequestedColumns>[0][number]

const col = (field: string, extra: Partial<TestColumn> = {}): TestColumn => ({
  field,
  ...extra,
})

describe("buildRequestedColumns", () => {
  it("asks for the visible columns", () => {
    expect(buildRequestedColumns([col("name"), col("cost"), col("onHand")])).toBe("name,cost,onHand")
  })

  it("leaves out hidden columns — the whole point of the change", () => {
    const columns = [col("name"), col("vendorName", { visible: false }), col("cost")]

    expect(buildRequestedColumns(columns)).toBe("name,cost")
  })

  it("treats a column with no `visible` flag as visible", () => {
    expect(buildRequestedColumns([col("name"), col("cost", { visible: true })])).toBe("name,cost")
  })

  it("skips the synthesised actions column and skeleton placeholders", () => {
    const columns = [
      col("name"),
      col("actions", { dataType: "actions" }),
      col("__skeleton_col_0"),
    ]

    expect(buildRequestedColumns(columns)).toBe("name")
  })

  it("puts required fields first and keeps them even when their column is hidden", () => {
    const columns = [col("name"), col("status", { visible: false })]

    expect(buildRequestedColumns(columns, ["itemStoreID", "status"])).toBe("itemStoreID,status,name")
  })

  it("does not repeat a required field that is also visible", () => {
    const columns = [col("itemStoreID"), col("name")]

    expect(buildRequestedColumns(columns, ["itemStoreID"])).toBe("itemStoreID,name")
  })

  it("returns undefined when there is nothing to ask for, so the request is unchanged", () => {
    // Columns resolve asynchronously (grid settings + column access). Sending
    // an empty selection during that window would ask the server for no
    // columns at all.
    expect(buildRequestedColumns([])).toBeUndefined()
    expect(buildRequestedColumns([col("actions", { dataType: "actions" })])).toBeUndefined()
    expect(buildRequestedColumns([], [])).toBeUndefined()
  })

  it("ignores blank field names", () => {
    expect(buildRequestedColumns([col("name"), col("  ")], ["", "itemStoreID"])).toBe(
      "itemStoreID,name"
    )
  })
})
