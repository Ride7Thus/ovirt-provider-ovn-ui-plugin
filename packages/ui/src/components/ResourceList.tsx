// WebAdmin-style grid: toolbar (search, actions, refresh), sortable columns,
// single row selection (click a row), empty/loading/error states.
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
import { SearchIcon, SyncAltIcon } from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr, type ThProps } from '@patternfly/react-table';
import { useMemo, useState, type ReactNode } from 'react';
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

  const select = (row: T | undefined) => {
    const id = row ? props.rowId(row) : null;
    setOwnSelected(id);
    props.onSelect?.(row);
  };

  const sortParams = (c: Column<T>, index: number): ThProps['sort'] | undefined =>
    c.sort
      ? {
          sortBy: { index: props.columns.findIndex((x) => x.key === sort.key), direction: sort.dir },
          onSort: (_e, _i, dir) => setSort({ key: c.key, dir }),
          columnIndex: index,
        }
      : undefined;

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
          <Table variant="compact" className="ovn-table" aria-label={props.id} isStickyHeader>
            <Thead>
              <Tr>
                {props.columns.map((c, i) => (
                  <Th key={c.key} sort={sortParams(c, i)} width={c.width} modifier={c.title ? 'nowrap' : 'fitContent'}>
                    {c.title}
                  </Th>
                ))}
              </Tr>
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
