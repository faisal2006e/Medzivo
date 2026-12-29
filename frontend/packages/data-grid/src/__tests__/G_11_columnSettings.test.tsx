import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { GridAdapterProvider } from '../adapters/GridAdapterProvider';
import { applyColumnUpdates, buildColumnAccessSave, mergeAccessIntoColumns } from '../settings/columnSettings';
import { useGridSettings } from '../settings/useGridSettings';
import type { Column } from '../types/grid';
import { createFakeAdapters, listed } from '../test/fakeAdapters';

const columns: Column[] = [
  { field: 'sku', headerName: 'SKU', width: 90 },
  { field: 'name', headerName: 'Name', width: 200 },
  { field: 'retailPrice', headerName: 'Price', width: 100, dataType: 'number' },
  { field: 'stockOnHand', headerName: 'On hand', width: 100, dataType: 'number' },
];

describe('G-11 column order and pinning (unit)', () => {
  it('G_11_the_save_payload_carries_sortOrder_and_isPinned', () => {
    const shown = [
      { ...columns[2], visible: true },
      { ...columns[0], visible: true, pinned: 'left' as const },
      { ...columns[1], visible: false },
      { ...columns[3], visible: true },
      { field: 'actions', headerName: 'Actions', width: 100, dataType: 'actions' as const },
    ];
    const dto = buildColumnAccessSave('products', shown, new Map([['retailPrice', 'average' as const]]));
    expect(dto.gridId).toBe('products');
    expect(dto.columns).toEqual([
      { field: 'retailPrice', allowedToView: true, width: 100, sortOrder: 0, aggregateType: 'avg', isPinned: false, displayName: null },
      { field: 'sku', allowedToView: true, width: 90, sortOrder: 1, aggregateType: null, isPinned: true, displayName: null },
      { field: 'name', allowedToView: false, width: 200, sortOrder: 2, aggregateType: null, isPinned: false, displayName: null },
      { field: 'stockOnHand', allowedToView: true, width: 100, sortOrder: 3, aggregateType: null, isPinned: false, displayName: null },
    ]);
  });

  it('G_11_order_and_pinning_are_restored_on_load', () => {
    const { columns: restored, aggregates } = mergeAccessIntoColumns(columns, {
      gridId: 'products',
      columns: [
        listed('sku', { sortOrder: 1, isPinned: true }),
        listed('name', { sortOrder: 2 }),
        listed('retailPrice', { sortOrder: 0, aggregateType: 'avg' }),
        listed('stockOnHand', { sortOrder: 3, allowedToView: false, width: 140 }),
      ],
    });
    expect(restored.map((c) => c.field)).toEqual(['retailPrice', 'sku', 'name', 'stockOnHand']);
    expect(restored.find((c) => c.field === 'sku')!.pinned).toBe('left');
    expect(restored.find((c) => c.field === 'name')!.pinned).toBeUndefined();
    expect(restored.find((c) => c.field === 'stockOnHand')).toMatchObject({ visible: false, width: 140 });
    expect(aggregates.get('retailPrice')).toBe('average');
  });

  it('G_11_columns_without_a_saved_position_keep_their_definition_order_at_the_end', () => {
    const { columns: restored } = mergeAccessIntoColumns(columns, {
      gridId: 'products',
      columns: [listed('stockOnHand', { sortOrder: 0 }), listed('sku'), listed('name'), listed('retailPrice')],
    });
    expect(restored.map((c) => c.field)).toEqual(['stockOnHand', 'sku', 'name', 'retailPrice']);
  });

  it('G_11_before_anything_is_saved_the_screen_decides_what_is_hidden_and_what_it_is_called', () => {
    const own: Column[] = [columns[0]!, { ...columns[1]!, visible: false }, { ...columns[2]!, headerName: '' }];
    const fromServer = [
      listed('sku', { displayName: 'Stock keeping unit' }),
      listed('name'),
      listed('retailPrice', { displayName: 'Retail price' }),
    ];
    const first = mergeAccessIntoColumns(own, { gridId: 'products', columns: fromServer, lastModified: null });
    expect(first.columns.map((c) => [c.headerName, c.visible])).toEqual([
      ['SKU', true],
      ['Name', false],
      ['Retail price', true],
    ]);
    // Once a choice is saved, it wins: the column was turned on in the chooser.
    const later = mergeAccessIntoColumns(own, {
      gridId: 'products',
      columns: fromServer,
      lastModified: '2026-12-28T10:00:00Z',
    });
    expect(later.columns[1]!.visible).toBe(true);
  });

  it('G_11_updateColumns_applies_the_grids_order_and_pinning_not_just_visibility_and_width', () => {
    const prev = columns.map((c) => ({ ...c, visible: true }));
    const fromGrid = [
      { ...prev[1], pinned: 'left' as const },
      { ...prev[0], width: 150 },
      { ...prev[2], pinned: undefined },
      { ...prev[3], visible: false },
      { field: 'actions', headerName: 'Actions', width: 100 },
    ];
    const next = applyColumnUpdates(prev, fromGrid);
    expect(next.map((c) => c.field)).toEqual(['name', 'sku', 'retailPrice', 'stockOnHand']);
    expect(next[0].pinned).toBe('left');
    expect(next[1].width).toBe(150);
    expect(next[3].visible).toBe(false);
    // Nothing changed → the same array, so state does not churn.
    expect(applyColumnUpdates(next, next)).toBe(next);
  });
});

describe('G-11 column order and pinning (hook, round trip through the adapter)', () => {
  it('G_11_a_reorder_and_a_pin_are_saved_with_sortOrder_and_isPinned', async () => {
    const fake = createFakeAdapters({
      access: { columns: [listed('sku'), listed('name'), listed('retailPrice'), listed('stockOnHand')] },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <GridAdapterProvider adapters={fake.adapters}>{children}</GridAdapterProvider>
    );
    const { result } = renderHook(() => useGridSettings('products', columns), { wrapper });
    await waitFor(() => expect(result.current.columnsReady).toBe(true));
    expect(result.current.columns.map((c) => c.field)).toEqual(['sku', 'name', 'retailPrice', 'stockOnHand']);

    // What the grid reports after the user drags Price to the front and pins it.
    const reordered = [
      { ...result.current.columns[2], pinned: 'left' as const },
      result.current.columns[0],
      result.current.columns[1],
      result.current.columns[3],
    ];
    act(() => result.current.updateColumns(reordered));
    expect(result.current.columns.map((c) => c.field)).toEqual(['retailPrice', 'sku', 'name', 'stockOnHand']);

    await waitFor(() => expect(fake.saveMine).toHaveBeenCalled(), { timeout: 4000 });
    const saved = fake.saveMine.mock.calls[fake.saveMine.mock.calls.length - 1][0];
    expect(saved.gridId).toBe('products');
    expect(saved.columns.map((c: any) => [c.field, c.sortOrder, c.isPinned])).toEqual([
      ['retailPrice', 0, true],
      ['sku', 1, false],
      ['name', 2, false],
      ['stockOnHand', 3, false],
    ]);
  });
});
