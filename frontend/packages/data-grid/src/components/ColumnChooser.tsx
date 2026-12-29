
import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { Column } from '../types/grid';

interface ColumnChooserProps {
  columns: Column[];
  onColumnVisibilityChange: (field: string, visible: boolean) => void;
  onClose: () => void;
}

export const ColumnChooser: React.FC<ColumnChooserProps> = ({
  columns,
  onColumnVisibilityChange,
  onClose
}) => {
  const [searchTerm, setSearchTerm] = useState('');

  const filteredColumns = columns.filter(column =>
    column.headerName.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="grid-dialog-scrim">
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <div className="grid-dialog" role="dialog" aria-modal="true" aria-label="Choose columns">
        <div className="grid-dialog-head">
          <h2 className="grid-dialog-title">Choose columns</h2>
          <button type="button" className="filter-close-button" onClick={onClose} aria-label="Close">
            <X size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          </button>
        </div>

        <div className="grid-dialog-body">
          <input
            type="text"
            placeholder="Find a column"
            aria-label="Find a column"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="filter-field"
          />

          <div className="grid-chooser-list">
            {filteredColumns.map(column => (
              <label key={column.field} className="grid-chooser-row">
                <input
                  type="checkbox"
                  checked={column.visible !== false}
                  onChange={(e) => onColumnVisibilityChange(column.field, e.target.checked)}
                />
                <span className="grid-chooser-name">{column.headerName}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="grid-dialog-foot">
          <button
            type="button"
            className="dg-button"
            onClick={() => {
              columns.forEach(col => onColumnVisibilityChange(col.field, true));
            }}
          >
            Show all
          </button>
          <button
            type="button"
            className="dg-button"
            onClick={() => {
              columns.forEach(col => onColumnVisibilityChange(col.field, false));
            }}
          >
            Hide all
          </button>
        </div>
      </div>
    </div>
  );
};
