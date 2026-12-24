import React, { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Check, Loader2, PackageSearch, Plus, Search, X } from 'lucide-react';
import { apiRequest } from '../../api/client';
import { formatMoney } from '../../utils/stockRequestExport';

export interface LookupCatalogItem {
  id: string;
  itemCode: string;
  sku: string;
  name: string;
  genericName: string | null;
  categoryId: string;
  categoryName: string;
  uom: string;
  unitPrice: number;
  qtyOnHand: number;
  qtyReserved: number;
  expiredQty: number;
  availableQty: number;
}

interface LookupResponse {
  items: LookupCatalogItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  warehouse: { id: string; code: string; name: string } | null;
}

interface CategoryOption {
  id: string;
  code: string;
  name: string;
  usage?: {
    totalProducts?: number;
  };
}

interface StockItemSearchPickerProps {
  branchId: string;
  warehouseId: string;
  currency: string;
  existingProductQtyMap: Map<string, number>;
  onSelectItem: (item: LookupCatalogItem) => void;
  onAddCustomRow?: () => void;
}

const PAGE_SIZE = 25;

export function StockItemSearchPicker({
  branchId,
  warehouseId,
  currency,
  existingProductQtyMap,
  onSelectItem,
  onAddCustomRow,
}: StockItemSearchPickerProps) {
  const [categoryId, setCategoryId] = useState<string>('ALL');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [extraItems, setExtraItems] = useState<LookupCatalogItem[]>([]);
  const [extraOffset, setExtraOffset] = useState<number>(PAGE_SIZE);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [hasMoreOverride, setHasMoreOverride] = useState<boolean | null>(null);
  const [highlightIdx, setHighlightIdx] = useState<number>(0);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const addedTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    return () => {
      if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    };
  }, []);

  // Reset pagination whenever filter criteria change
  useEffect(() => {
    setExtraItems([]);
    setExtraOffset(PAGE_SIZE);
    setHasMoreOverride(null);
    setHighlightIdx(0);
  }, [categoryId, debouncedSearch, warehouseId, branchId]);

  const categoriesQuery = useQuery({
    queryKey: ['product-categories-sir'],
    queryFn: () =>
      apiRequest<{ categories: CategoryOption[] }>('/api/products/categories?includeInactive=false'),
    staleTime: 60_000,
  });

  const buildLookupUrl = (offset: number) => {
    const qs = new URLSearchParams();
    if (categoryId && categoryId !== 'ALL') qs.set('categoryId', categoryId);
    if (debouncedSearch) qs.set('search', debouncedSearch);
    if (warehouseId) qs.set('warehouseId', warehouseId);
    if (branchId) qs.set('branchId', branchId);
    qs.set('limit', String(PAGE_SIZE));
    qs.set('offset', String(offset));
    return `/api/inventory/stock-requests/item-lookup?${qs.toString()}`;
  };

  const lookupQuery = useQuery({
    queryKey: ['sir-item-lookup', branchId, warehouseId, categoryId, debouncedSearch],
    queryFn: () => apiRequest<LookupResponse>(buildLookupUrl(0)),
    placeholderData: keepPreviousData,
  });

  const categories = categoriesQuery.data?.categories || [];
  const baseItems = lookupQuery.data?.items || [];
  const totalCount = lookupQuery.data?.total ?? 0;
  const warehouseName = lookupQuery.data?.warehouse?.name || 'Central Main Store';

  const items = useMemo(() => {
    if (extraItems.length === 0) return baseItems;
    const seen = new Set(baseItems.map((i) => i.id));
    return [...baseItems, ...extraItems.filter((i) => !seen.has(i.id))];
  }, [baseItems, extraItems]);

  const hasMore = hasMoreOverride !== null ? hasMoreOverride : Boolean(lookupQuery.data?.hasMore);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const nextPage = await apiRequest<LookupResponse>(buildLookupUrl(extraOffset));
      setExtraItems((prev) => [...prev, ...nextPage.items]);
      setExtraOffset((prev) => prev + PAGE_SIZE);
      setHasMoreOverride(nextPage.hasMore);
    } finally {
      setLoadingMore(false);
    }
  };

  const triggerSelect = (item: LookupCatalogItem) => {
    onSelectItem(item);
    setLastAdded(`${item.itemCode} · ${item.name}`);
    if (addedTimerRef.current) window.clearTimeout(addedTimerRef.current);
    addedTimerRef.current = window.setTimeout(() => setLastAdded(null), 1800);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((prev) => (items.length > 0 ? Math.min(prev + 1, items.length - 1) : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && items.length > 0) {
      e.preventDefault();
      const target = items[Math.min(highlightIdx, items.length - 1)];
      if (target) triggerSelect(target);
    } else if (e.key === 'Escape' && searchInput) {
      e.preventDefault();
      setSearchInput('');
    }
  };

  const clearFilters = () => {
    setCategoryId('ALL');
    setSearchInput('');
    setDebouncedSearch('');
    searchInputRef.current?.focus();
  };

  const hasActiveFilters = categoryId !== 'ALL' || searchInput.trim() !== '';

  return (
    <div className="border border-slate-200 rounded-lg bg-slate-50/60 overflow-hidden">
      {/* Header & Controls */}
      <div className="px-4 py-3 border-b border-slate-200 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageSearch className="w-4 h-4 text-slate-700 shrink-0" />
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                Search & Add Items from Catalog
              </h3>
              <p className="text-[11px] text-slate-500">
                Filter by category and search by item code or name · Live stock from {warehouseName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {lastAdded && (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded">
                <Check className="w-3 h-3" />
                Added {lastAdded}
              </span>
            )}
            {onAddCustomRow && (
              <button
                type="button"
                onClick={onAddCustomRow}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Custom Row
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-4">
            <label htmlFor="sir-category-filter" className="sr-only">
              Product Category
            </label>
            <select
              id="sir-category-filter"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            >
              <option value="ALL">All Product Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                  {typeof cat.usage?.totalProducts === 'number'
                    ? ` (${cat.usage.totalProducts})`
                    : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-8 relative">
            <label htmlFor="sir-item-search" className="sr-only">
              Search by Item Code or Item Name
            </label>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              id="sir-item-search"
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search by item code, SKU, barcode, or item name... (Enter to quick-add)"
              className="w-full pl-9 pr-16 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
            <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
              {lookupQuery.isFetching && (
                <Loader2 className="w-3.5 h-3.5 text-slate-400 animate-spin" />
              )}
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedSearch('');
                    searchInputRef.current?.focus();
                  }}
                  className="p-0.5 text-slate-400 hover:text-slate-700 rounded"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Results Area */}
      {lookupQuery.isError ? (
        <div className="px-4 py-6 text-center text-xs text-red-700">
          Unable to load catalog items right now. Please try again.
        </div>
      ) : lookupQuery.isLoading && items.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Searching catalog items...
        </div>
      ) : items.length === 0 ? (
        <div className="px-4 py-7 text-center space-y-2">
          <p className="text-xs font-medium text-slate-700">
            No matching items found
            {debouncedSearch ? ` for "${debouncedSearch}"` : ''}.
          </p>
          <p className="text-[11px] text-slate-500">
            Try a different keyword, switch product category, or clear your filters.
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="max-h-64 overflow-y-auto overflow-x-auto bg-white">
            <table className="w-full text-xs min-w-[680px] border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold w-28">Item Code</th>
                  <th className="px-3 py-2 text-left font-semibold">Item Name</th>
                  <th className="px-3 py-2 text-left font-semibold w-20">UOM</th>
                  <th className="px-3 py-2 text-right font-semibold w-32">Available Stock</th>
                  <th className="px-3 py-2 text-right font-semibold w-28">Unit Price</th>
                  <th className="px-3 py-2 text-right font-semibold w-28">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item, idx) => {
                  const qtyInForm = existingProductQtyMap.get(item.id) || 0;
                  const isHighlighted = idx === highlightIdx;
                  const stockClass =
                    item.availableQty <= 0
                      ? 'text-red-600 font-semibold'
                      : item.availableQty <= 10
                        ? 'text-amber-700 font-semibold'
                        : 'text-emerald-700 font-semibold';
                  return (
                    <tr
                      key={item.id}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onDoubleClick={() => triggerSelect(item)}
                      className={`transition-colors ${
                        isHighlighted ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-3 py-2 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap">
                        {item.itemCode}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900 leading-tight">{item.name}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {item.categoryName}
                          {item.genericName ? ` · ${item.genericName}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-700 font-medium whitespace-nowrap">
                        {item.uom}
                      </td>
                      <td className={`px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap ${stockClass}`}>
                        {item.availableQty <= 0
                          ? 'Out of stock'
                          : `${item.availableQty} ${item.uom}`}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatMoney(item.unitPrice, currency)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => triggerSelect(item)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors ${
                            qtyInForm > 0
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-slate-900 text-white border-slate-900 hover:bg-slate-800'
                          }`}
                        >
                          <Plus className="w-3 h-3" />
                          {qtyInForm > 0 ? `Add (+${qtyInForm})` : 'Add'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-2 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <span>
              Showing <span className="font-semibold text-slate-900 tabular-nums">{items.length}</span> of{' '}
              <span className="font-semibold text-slate-900 tabular-nums">{totalCount}</span> matching{' '}
              {totalCount === 1 ? 'item' : 'items'}
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="ml-2 text-blue-700 hover:underline font-medium"
                >
                  Clear filters
                </button>
              )}
            </span>
            {hasMore && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={handleLoadMore}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-50"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Loading...
                  </>
                ) : (
                  `Load more (${totalCount - items.length} remaining)`
                )}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
