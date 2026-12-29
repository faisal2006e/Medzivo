import React, { useState, useCallback, useEffect, useRef } from "react";
import { LoaderCircle, X } from "lucide-react";
import { Column, HeaderSearchConfig } from "../types/grid";
import { tryGetGridAdapters } from "../adapters/GridAdapterProvider";

interface HeaderSearchRowProps {
  columns: Column[];
  showCheckboxes?: boolean;
  /** Sticky inline-start offset (px) per field for the frozen pinned-left run,
   *  from Grid.tsx. The filter cells must freeze with their columns, otherwise
   *  the filter inputs scroll out from under the pinned headers. */
  pinnedLeftOffsets?: Record<string, number>;
  headerSearchConfig: HeaderSearchConfig;
  onHeaderSearch: (field: string, value: string) => void;
  debounceMs?: number;
  isSearching?: boolean;
}

/** At the end of a box while its search runs; the clear button takes the same place. */
const SearchSpinner: React.FC = () => (
  <span className="header-search-spinner">
    <LoaderCircle size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
  </span>
);

const ClearButton: React.FC<{ onClear: () => void; title: string }> = ({ onClear, title }) => (
  <button
    className="header-search-clear"
    onClick={onClear}
    title={title}
    aria-label={title}
    type="button"
  >
    <X size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
  </button>
);

const YES_NO = { true: "Yes", false: "No" };

// Tri-state boolean filter: "" (no filter) → "true" → "false" → ""
const BooleanFilterToggle: React.FC<{
  value: string;
  onChange: (value: string) => void;
  title: string;
  labels?: { true: string; false: string };
}> = ({ value, onChange, title, labels = YES_NO }) => {
  const state: "none" | "true" | "false" =
    value === "true" ? "true" : value === "false" ? "false" : "none";

  const handleClick = useCallback(() => {
    if (state === "none") onChange("true");
    else if (state === "true") onChange("false");
    else onChange("");
  }, [state, onChange]);

  const tooltip =
    state === "none"
      ? `${title}: show all (click to filter ${labels.true})`
      : state === "true"
        ? `${title}: ${labels.true} only (click to filter ${labels.false})`
        : `${title}: ${labels.false} only (click to clear)`;

  return (
    <button
      type="button"
      className={`header-search-bool header-search-bool--${state}`}
      onClick={handleClick}
      title={tooltip}
      aria-label={tooltip}
    >
      {state === "none" ? "Any" : labels[state]}
    </button>
  );
};

export const HeaderSearchRow: React.FC<HeaderSearchRowProps> = ({
  columns,
  showCheckboxes = false,
  pinnedLeftOffsets,
  headerSearchConfig,
  onHeaderSearch,
  debounceMs = 500,
  isSearching = false,
}) => {
  const [localSearchValues, setLocalSearchValues] = useState<HeaderSearchConfig>({});
  const [pendingFields, setPendingFields] = useState<Set<string>>(new Set());
  const debounceTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Sync local values with external config
  useEffect(() => {
    setLocalSearchValues(headerSearchConfig);
  }, [headerSearchConfig]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      Object.values(debounceTimers.current).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  // Clear pending fields when search completes
  useEffect(() => {
    if (!isSearching) {
      setPendingFields(new Set());
    }
  }, [isSearching]);

  const handleSearchChange = useCallback(
    (field: string, value: string) => {
      // Update local state immediately for responsive UI
      setLocalSearchValues((prev) => ({
        ...prev,
        [field]: value,
      }));

      // Mark field as pending
      setPendingFields((prev) => new Set(prev).add(field));

      // Clear existing timer for this field
      if (debounceTimers.current[field]) {
        clearTimeout(debounceTimers.current[field]);
      }

      // Set new debounce timer
      debounceTimers.current[field] = setTimeout(() => {
        onHeaderSearch(field, value);
      }, debounceMs);
    },
    [onHeaderSearch, debounceMs]
  );

  // Immediate (no debounce) search trigger — used for checkbox and date pickers
  const handleImmediateSearch = useCallback(
    (field: string, value: string) => {
      setLocalSearchValues((prev) => ({
        ...prev,
        [field]: value,
      }));
      if (debounceTimers.current[field]) {
        clearTimeout(debounceTimers.current[field]);
      }
      setPendingFields((prev) => new Set(prev).add(field));
      onHeaderSearch(field, value);
    },
    [onHeaderSearch]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>, field: string) => {
      if (e.key === "Enter") {
        // Trigger search immediately on Enter
        if (debounceTimers.current[field]) {
          clearTimeout(debounceTimers.current[field]);
        }
        setPendingFields((prev) => new Set(prev).add(field));
        onHeaderSearch(field, localSearchValues[field] || "");
      }
    },
    [onHeaderSearch, localSearchValues]
  );

  const handleClearSearch = useCallback(
    (field: string) => {
      setLocalSearchValues((prev) => ({
        ...prev,
        [field]: "",
      }));
      if (debounceTimers.current[field]) {
        clearTimeout(debounceTimers.current[field]);
      }
      setPendingFields((prev) => new Set(prev).add(field));
      onHeaderSearch(field, "");
    },
    [onHeaderSearch]
  );

  const visibleColumns = columns.filter((column) => column.visible !== false);

  const renderFilterInput = (column: Column, hasValue: boolean, showSpinner: boolean) => {
    const currentValue = localSearchValues[column.field] || "";

    // Boolean — tri-state toggle button (no filter / Yes / No)
    if (column.dataType === "boolean") {
      return (
        <div className="header-search-input-container">
          <BooleanFilterToggle
            value={currentValue}
            onChange={(v) => handleImmediateSearch(column.field, v)}
            title={column.headerName}
            labels={column.booleanLabels}
          />
        </div>
      );
    }

    const boxClass = (kind = "") =>
      `header-search-input ${kind} ${hasValue ? "has-value" : ""} ${showSpinner ? "is-searching" : ""}`;
    const endOfBox = (clearTitle: string) =>
      showSpinner ? (
        <SearchSpinner />
      ) : hasValue ? (
        <ClearButton onClear={() => handleClearSearch(column.field)} title={clearTitle} />
      ) : null;

    // Date — the host's date input when it supplies one (the clinic's format
    // and week), otherwise the browser's native picker. A datetime column
    // filters by day either way: ServerGrid strips the time before sending.
    const HostDateInput = tryGetGridAdapters()?.DateInput;
    if (HostDateInput && (column.dataType === "date" || column.dataType === "datetime")) {
      return (
        <div className="header-search-input-container has-picker">
          <HostDateInput
            className={boxClass("header-search-date")}
            value={(currentValue ?? "").slice(0, 10)}
            onChange={(next) => handleImmediateSearch(column.field, next)}
            ariaLabel={`Filter ${column.headerName}`}
          />
          {endOfBox("Clear filter")}
        </div>
      );
    }

    // The browser's own date, date-and-time and time pickers
    if (
      column.dataType === "date" ||
      column.dataType === "datetime" ||
      column.dataType === "time"
    ) {
      return (
        <div className="header-search-input-container has-picker">
          <input
            type={column.dataType === "datetime" ? "datetime-local" : column.dataType}
            className={boxClass(`header-search-${column.dataType}`)}
            value={currentValue}
            onChange={(e) => handleImmediateSearch(column.field, e.target.value)}
            title={`Filter ${column.headerName}`}
            aria-label={`Filter ${column.headerName}`}
          />
          {endOfBox("Clear filter")}
        </div>
      );
    }

    // Default text/number search. The box itself says nothing: it stands under
    // its own heading, and its name is there for whoever cannot see that.
    // A figure that is written with more than digits ("135/82") needs a text box:
    // the browser's number box drops the rest without a word. Letters stay out.
    const isNumber = column.dataType === "number";
    const isWritten = isNumber && column.searchFilters !== undefined;
    return (
      <div className="header-search-input-container">
        <input
          type={isNumber && !isWritten ? "number" : "text"}
          className={boxClass(isNumber ? "is-number" : "")}
          value={currentValue}
          onChange={(e) =>
            handleSearchChange(
              column.field,
              isWritten ? e.target.value.replace(/[^\d\s./-]/g, "") : e.target.value,
            )
          }
          onKeyDown={(e) => handleKeyDown(e, column.field)}
          title={`Search ${column.headerName}`}
          aria-label={`Search ${column.headerName}`}
        />
        {endOfBox("Clear search")}
      </div>
    );
  };

  return (
    <tr className="header-search-row">
      {/* Checkbox column placeholder */}
      {showCheckboxes && <th className="header-search-cell grid-check-cell" />}

      {visibleColumns.map((column) => {
        const hasValue = !!localSearchValues[column.field];
        const isPending = pendingFields.has(column.field);
        const showSpinner = isPending && isSearching;

        const pinnedOffset = pinnedLeftOffsets?.[column.field];
        const isPinned = pinnedOffset !== undefined;

        return (
          <th
            key={`search-${column.field}`}
            className={`header-search-cell${isPinned ? " pinned-left" : ""}`}
            style={{
              width: column.width || 95,
              ...(isPinned && { insetInlineStart: pinnedOffset }),
            }}
          >
            {column.filterable ? (
              renderFilterInput(column, hasValue, showSpinner)
            ) : (
              <div className="header-search-disabled" />
            )}
          </th>
        );
      })}
    </tr>
  );
};
