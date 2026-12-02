// WebAdmin-style grid: toolbar (search, actions, refresh), sortable and
// resizable columns, single row selection (click a row), empty/loading/error
// states.
//
// Sortable headers use PatternFly's sort markup, written out here so that the
// resize grip sits next to the sort button, not inside it: WebKit gives the
// events of a button's content to the button. The grips are always visible
// as column separators.
import {
  Button,
  EmptyState,
  EmptyStateBody,
  EmptyStateHeader,
  EmptyStateIcon,
  SearchInput,
  Switch,
  Toolbar,
  ToolbarContent,
  ToolbarGroup,
  ToolbarItem,
} from '@patternfly/react-core';
import { ArrowsAltVIcon, LongArrowAltDownIcon, LongArrowAltUpIcon, SearchIcon, SyncAltIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useAutoRefresh } from '../app/refresh';
import { useT } from '../i18n';
import { ErrorAlert, Loading } from './States';

export interface Column<T> {
  key: string;
  title: string;
  render: (row: T) => ReactNode;
  /** Sort value; columns without it are not sortable. */
  sort?: (row: T) => string | number | null | undefined;
  width?: 10 | 15 | 20 | 25 | 30 | 40 | 50 | 60;
  nowrap?: boolean;
}

export interface ResourceListProps<T> {
  id: string;
  rows: T[] | undefined;
  rowId: (row: T) => string;
  columns: Column<T>[];
  isLoading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  onRefresh?: () => void;
  /** Text the search box matches against (lower-cased). */
  searchText?: (row: T) => string;
  /** Toolbar actions; get the selected row. */
  actions?: (selected: T | undefined) => ReactNode;
  /** Extra toolbar items (filters). */
  filters?: ReactNode;
  emptyTitle: string;
  emptyBody?: ReactNode;
  defaultSort?: { key: string; dir: 'asc' | 'desc' };
  selectedId?: string | null;
  onSelect?: (row: T | undefined) => void;
  /** Hide the toolbar's auto refresh switch (sub-tables in details). */
  compact?: boolean;
}

const WIDTHS_KEY = 'ovn-ui.columns.';
const MIN_WIDTH = 40;

/**
 * Column widths set by dragging the right edge of a header, per list id, in
 * localStorage. While none is set the browser sizes the columns; the last
 * column never gets a width and takes the rest of the row.
 */
function useColumnWidths(id: string) {
  const key = WIDTHS_KEY + id;
  const [widths, setWidths] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, number>;
    } catch {
      return {};
    }
  });
  const save = (next: Record<string, number>) => {
    setWidths(next);
    if (Object.keys(next).length) localStorage.setItem(key, JSON.stringify(next));
    else localStorage.removeItem(key);
  };
  return { widths, setWidths, save };
}

function cmp(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

export function ResourceList<T>(props: ResourceListProps<T>) {
  const { t } = useT();
  const auto = useAutoRefresh();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState(props.defaultSort ?? { key: props.columns[0].key, dir: 'asc' as const });
  const [ownSelected, setOwnSelected] = useState<string | null>(null);
  const selectedId = props.selectedId !== undefined ? props.selectedId : ownSelected;

  const rows = useMemo(() => {
    let r = props.rows ?? [];
    const q = search.trim().toLowerCase();
    if (q && props.searchText) r = r.filter((row) => props.searchText!(row).toLowerCase().includes(q));
    const col = props.columns.find((c) => c.key === sort.key);
    if (col?.sort) {
      const s = col.sort;
      r = [...r].sort((a, b) => cmp(s(a), s(b)) * (sort.dir === 'asc' ? 1 : -1));
    }
    return r;
  }, [props.rows, props.searchText, props.columns, search, sort]);

  const selected = rows.find((r) => props.rowId(r) === selectedId);

  const cols = useColumnWidths(props.id);
  const tableRef = useRef<HTMLTableElement>(null);
  /** set while dragging: the click that ends a drag must not sort */
  const resizing = useRef(false);
  const resizable = (i: number) => i < props.columns.length - 1 && !!props.columns[i].title;
  const fixed = Object.keys(cols.widths).length > 0;

  const startResize = (e: ReactPointerEvent, key: string) => {
    e.preventDefault();
    e.stopPropagation();
    resizing.current = true;
    const ths = [...(tableRef.current?.querySelectorAll<HTMLElement>(':scope > thead > tr > th') ?? [])];
    const base: Record<string, number> = {};
    props.columns.forEach((c, i) => {
      if (i < props.columns.length - 1 && ths[i]) base[c.key] = cols.widths[c.key] ?? Math.round(ths[i].getBoundingClientRect().width);
    });
    const startX = e.clientX;
    const startW = base[key];
    let current = base;
    const move = (ev: PointerEvent) => {
      current = { ...base, [key]: Math.max(MIN_WIDTH, Math.round(startW + ev.clientX - startX)) };
      cols.setWidths(current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('ovn-col-resizing');
      cols.save(current);
      setTimeout(() => (resizing.current = false), 0);
    };
    document.body.classList.add('ovn-col-resizing');
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** double click on an edge: back to automatic widths for the whole table */
  const resetWidths = (e: ReactMouseEvent) => {
    e.stopPropagation();
    cols.save({});
  };

  const select = (row: T | undefined) => {
    const id = row ? props.rowId(row) : null;
    setOwnSelected(id);
    props.onSelect?.(row);
  };

  const sortBy = (c: Column<T>) => {
    if (resizing.current) return;
    setSort({ key: c.key, dir: sort.key === c.key && sort.dir === 'asc' ? 'desc' : 'asc' });
  };

  const header = (c: Column<T>, i: number) => {
    const sorted = !!c.sort && sort.key === c.key;
    const SortIcon = sorted ? (sort.dir === 'asc' ? LongArrowAltUpIcon : LongArrowAltDownIcon) : ArrowsAltVIcon;
    const classes = [c.sort && 'pf-v5-c-table__sort', sorted && 'pf-m-selected', resizable(i) && 'ovn-th-resizable'].filter(Boolean).join(' ');
    return (
      <Th
        key={c.key}
        width={fixed ? undefined : c.width}
        modifier={c.title ? 'nowrap' : 'fitContent'}
        style={cols.widths[c.key] ? { width: cols.widths[c.key] } : undefined}
        className={classes || undefined}
        aria-sort={sorted ? `${sort.dir}ending` : undefined}
      >
        {c.sort ? (
          <button type="button" className="pf-v5-c-table__button" onClick={() => sortBy(c)}>
            <div className="pf-v5-c-table__button-content">
              <span className="pf-v5-c-table__text">{c.title}</span>
              <span className="pf-v5-c-table__sort-indicator">
                <SortIcon />
              </span>
            </div>
          </button>
        ) : (
          c.title
        )}
        {resizable(i) && (
          <span
            className="ovn-col-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label={t('common.resizeColumn', { name: c.title })}
            title={t('common.resizeColumn', { name: c.title })}
            onPointerDown={(e) => startResize(e, c.key)}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={resetWidths}
            data-testid={`resize-${c.key}`}
          />
        )}
      </Th>
    );
  };

  return (
    <div data-testid={`list-${props.id}`}>
      <Toolbar className="ovn-toolbar" clearAllFilters={() => setSearch('')}>
        <ToolbarContent>
          {props.searchText && (
            <ToolbarItem variant="search-filter">
              <SearchInput
                placeholder={t('common.search')}
                value={search}
                onChange={(_e, v) => setSearch(v)}
                onClear={() => setSearch('')}
                data-testid="search"
                style={{ width: 260 }}
              />
            </ToolbarItem>
          )}
          {props.filters}
          {props.actions && <ToolbarGroup variant="button-group">{props.actions(selected)}</ToolbarGroup>}
          <ToolbarGroup align={{ default: 'alignRight' }} variant="icon-button-group">
            {!props.compact && (
              <ToolbarItem alignSelf="center">
                <Switch
                  id={`auto-${props.id}`}
                  label={t('common.autoRefresh')}
                  isChecked={auto.enabled}
                  onChange={(_e, v) => auto.setEnabled(v)}
                  isReversed
                />
              </ToolbarItem>
            )}
            {props.onRefresh && (
              <ToolbarItem>
                <Button variant="plain" aria-label={t('common.refresh')} onClick={props.onRefresh} data-testid="refresh">
                  <SyncAltIcon />
                </Button>
              </ToolbarItem>
            )}
            <ToolbarItem alignSelf="center">
              <span className="ovn-muted" data-testid="row-count">
                {t('common.items', { n: rows.length })}
              </span>
            </ToolbarItem>
          </ToolbarGroup>
        </ToolbarContent>
      </Toolbar>
      <div className="ovn-table-wrap">
        {props.error != null && !props.rows ? (
          <div style={{ padding: 12 }}>
            <ErrorAlert error={props.error} onRetry={props.onRetry} />
          </div>
        ) : props.isLoading && !props.rows ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState variant="sm" data-testid="empty-state">
            <EmptyStateHeader
              titleText={search ? t('common.noMatch') : props.emptyTitle}
              headingLevel="h3"
              icon={<EmptyStateIcon icon={SearchIcon} />}
            />
            {!search && props.emptyBody && <EmptyStateBody>{props.emptyBody}</EmptyStateBody>}
          </EmptyState>
        ) : (
          <Table
            ref={tableRef}
            variant="compact"
            className={`ovn-table${fixed ? ' ovn-table-fixed' : ''}`}
            aria-label={props.id}
            isStickyHeader
            style={fixed ? { minWidth: Object.values(cols.widths).reduce((a, b) => a + b, 0) + 120 } : undefined}
          >
            <Thead>
              <Tr>{props.columns.map(header)}</Tr>
            </Thead>
            <Tbody>
              {rows.map((row) => {
                const id = props.rowId(row);
                const isSel = id === selectedId;
                return (
                  <Tr
                    key={id}
                    className={isSel ? 'ovn-selected' : undefined}
                    onRowClick={() => select(isSel ? undefined : row)}
                    isClickable
                    data-testid={`row-${id}`}
                    aria-selected={isSel}
                  >
                    {props.columns.map((c) => (
                      <Td key={c.key} dataLabel={c.title} modifier={c.nowrap ? 'nowrap' : !c.title ? 'fitContent' : undefined}>
                        {c.render(row)}
                      </Td>
                    ))}
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        )}
      </div>
    </div>
  );
}
