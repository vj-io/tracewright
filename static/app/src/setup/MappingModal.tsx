// Status: run locally
// "Edit mapping" on the Trace model card: the label and issue types of each kind and the three severity labels.
// saveSettings checks the same rules again on the server.
import { useState } from 'react';
import { ErrorMessage, HelperMessage, Label } from '@atlaskit/form';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import Textfield from '@atlaskit/textfield';
import type { Kind, Settings } from '@shared/types';
import type { ApiError } from '../api';
import { ConfirmModal } from '../components/ConfirmModal';
import { KIND_LABEL } from '../format';
import { SubHeading } from './parts';

const KINDS: Kind[] = ['requirement', 'hazard', 'control', 'test'];
const SEVERITIES = ['1', '2', '3'] as const;
const labelFieldStyle = xcss({ width: '220px' });

type Severity = (typeof SEVERITIES)[number];
type Mapping = { labels: Record<Kind, string>; types: Record<Kind, string>; severity: Record<Severity, string> };

/** "Test Case, , Test" → ["Test Case", "Test"]. */
const typeList = (text: string) => text.split(',').map((t) => t.trim()).filter(Boolean);

/** Field id → message. Kind and severity labels share one namespace: Tracewright matches labels ignoring case. */
export function mappingErrors(m: Mapping): Record<string, string> {
  const fields: [string, string][] = [
    ...KINDS.map((k): [string, string] => [`label-${k}`, m.labels[k].trim()]),
    ...SEVERITIES.map((s): [string, string] => [`severity-${s}`, m.severity[s].trim()]),
  ];
  const errors: Record<string, string> = {};
  for (const [id, value] of fields) {
    if (!value) errors[id] = 'Enter a label.';
    else if (/\s/.test(value)) errors[id] = 'Jira labels cannot contain spaces.';
    else if (fields.some(([other, v]) => other !== id && v.toLowerCase() === value.toLowerCase()))
      errors[id] = 'Each kind and severity needs its own label.';
  }
  return errors;
}

export function MappingModal({
  settings,
  onClose,
  onSave,
}: {
  settings: Settings;
  onClose: () => void;
  onSave: (next: Settings) => Promise<ApiError | null>;
}) {
  const [m, setM] = useState<Mapping>(() => ({
    labels: { ...settings.kindLabels },
    types: Object.fromEntries(KINDS.map((k) => [k, settings.kindIssueTypes[k].join(', ')])) as Record<Kind, string>,
    severity: { ...settings.severityLabels },
  }));
  const errors = mappingErrors(m);
  const field = (id: string, label: string, value: string, onChange: (v: string) => void, helper?: string) => (
    <Stack space="space.050" grow={helper ? 'fill' : undefined}>
      <Label htmlFor={`tw-map-${id}`}>{label}</Label>
      <Box xcss={helper ? undefined : labelFieldStyle}>
        <Textfield id={`tw-map-${id}`} value={value} onChange={(e) => onChange(e.currentTarget.value)} isInvalid={!!errors[id]} />
      </Box>
      {errors[id] ? <ErrorMessage>{errors[id]}</ErrorMessage> : helper ? <HelperMessage>{helper}</HelperMessage> : null}
    </Stack>
  );
  return (
    <ConfirmModal
      title="Edit trace mapping"
      confirmLabel="Save mapping"
      width="large"
      canConfirm={Object.keys(errors).length === 0}
      onClose={onClose}
      onConfirm={() =>
        onSave({
          ...settings,
          kindLabels: Object.fromEntries(KINDS.map((k) => [k, m.labels[k].trim()])) as Record<Kind, string>,
          kindIssueTypes: Object.fromEntries(KINDS.map((k) => [k, typeList(m.types[k])])) as Record<Kind, string[]>,
          severityLabels: { '1': m.severity['1'].trim(), '2': m.severity['2'].trim(), '3': m.severity['3'].trim() },
        })
      }
    >
      <Text as="p">
        An issue joins the trace model as a kind when it has the kind's label, or when its issue type is one of the kind's
        issue types.
      </Text>
      {KINDS.map((k) => (
        <Inline key={k} space="space.200" alignBlock="start" shouldWrap>
          {field(`label-${k}`, `${KIND_LABEL[k]} label`, m.labels[k], (v) => setM({ ...m, labels: { ...m.labels, [k]: v } }))}
          {field(
            `types-${k}`,
            `${KIND_LABEL[k]} issue types`,
            m.types[k],
            (v) => setM({ ...m, types: { ...m.types, [k]: v } }),
            'Comma-separated. Leave empty for any type with the label.',
          )}
        </Inline>
      ))}
      <SubHeading>Hazard severity labels</SubHeading>
      <Inline space="space.200" alignBlock="start" shouldWrap>
        {SEVERITIES.map((s) => (
          <Box key={s}>
            {field(`severity-${s}`, `Severity ${s} label${s === '3' ? ' (most severe)' : ''}`, m.severity[s], (v) =>
              setM({ ...m, severity: { ...m.severity, [s]: v } }),
            )}
          </Box>
        ))}
      </Inline>
    </ConfirmModal>
  );
}
