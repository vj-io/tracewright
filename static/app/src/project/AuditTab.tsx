// Status: generated, not run
// S2 Audit tab: the append-only log, filterable by action, exportable as CSV.
import { useState } from 'react';
import Button from '@atlaskit/button/new';
import DynamicTable from '@atlaskit/dynamic-table';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import Select from '@atlaskit/select';
import names from '../../../../names.json';
import { call, type ApiError } from '../api';
import { ErrorState, ResolverView } from '../components/states';
import { RelTime } from '../components/ui';
import { useResolver } from '../hooks';

type Option = { label: string; value: string };
const ALL: Option = { label: 'All actions', value: '' };
const ACTIONS: Option[] = [ALL, ...names.auditActions.map((a) => ({ label: a, value: a }))];
const filterStyle = xcss({ width: '260px' });

/** Detail objects are small key/value maps; show them as one readable line. */
export function detailText(detail: Record<string, unknown>): string {
  return Object.entries(detail)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}

export function AuditTab({ projectKey }: { projectKey: string }) {
  const [action, setAction] = useState<Option>(ALL);
  const r = useResolver('listAudit', { projectKey, action: action.value || undefined, limit: 200 });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<ApiError | null>(null);

  async function exportCsv() {
    setExporting(true);
    setExportError(null);
    const res = await call('exportAudit', { projectKey });
    setExporting(false);
    if (!res.ok) return setExportError(res.error);
    const url = URL.createObjectURL(new Blob([res.data.csv], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: res.data.filename });
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.100">
        <Box xcss={filterStyle}>
          <Select<Option>
            inputId="tw-audit-filter"
            aria-label="Filter by action"
            options={ACTIONS}
            value={action}
            onChange={(v) => setAction(v ?? ALL)}
          />
        </Box>
        <Inline space="space.150" alignBlock="center">
          <Text size="small" color="color.text.subtle">
            Entries are append-only.
          </Text>
          <Button onClick={() => void exportCsv()} isLoading={exporting}>
            Export CSV
          </Button>
        </Inline>
      </Inline>
      {exportError ? <ErrorState error={exportError} onRetry={() => void exportCsv()} /> : null}
      <ResolverView state={r.state} onRetry={r.reload}>
        {(rows) => (
          <DynamicTable
            head={{
              cells: [
                { key: 'when', content: 'When', width: 13 },
                { key: 'who', content: 'Who', width: 13 },
                { key: 'action', content: 'Action', width: 18 },
                { key: 'target', content: 'Target', width: 14 },
                { key: 'detail', content: 'Detail', width: 42 },
              ],
            }}
            rows={rows.map((e) => ({
              key: e.auditId,
              cells: [
                { key: 'when', content: <RelTime iso={e.at} /> },
                { key: 'who', content: e.actor ?? 'Tracewright' },
                { key: 'action', content: <code>{e.action}</code> },
                { key: 'target', content: `${e.targetType} ${e.targetId}` },
                { key: 'detail', content: <Text size="small">{detailText(e.detail)}</Text> },
              ],
            }))}
            rowsPerPage={20}
            emptyView={<Text>{action.value ? `No ${action.value} entries yet.` : 'No audit entries yet.'}</Text>}
          />
        )}
      </ResolverView>
    </Stack>
  );
}
