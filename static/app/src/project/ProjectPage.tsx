// Status: run locally
// S2: the project page (module tw-release-page): version picker and four tabs.
import { useEffect, useState } from 'react';
import { view } from '@forge/bridge';
import Heading from '@atlaskit/heading';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import Select from '@atlaskit/select';
import Tabs, { Tab, TabList, TabPanel } from '@atlaskit/tabs';
import { useResolver } from '../hooks';
import { SetupLink } from '../setup/SetupLink';
import { AuditTab } from './AuditTab';
import { ChangesTab } from './ChangesTab';
import { PlanTab } from './PlanTab';
import { ReadinessTab } from './ReadinessTab';

const TABS = ['readiness', 'changes', 'plan', 'audit'] as const;
type Option = { label: string; value: string };
const ALL: Option = { label: 'All versions', value: '' };

const pickerStyle = xcss({ width: '220px' });
const panelStyle = xcss({ paddingBlockStart: 'space.300', width: '100%' });

export function ProjectPage({ projectKey }: { projectKey: string }) {
  const [tab, setTab] = useState(0);
  const [version, setVersion] = useState<Option>(ALL);
  const versions = useResolver('listVersions', { projectKey });
  const options: Option[] = [
    ALL,
    ...(versions.state.status === 'ok' ? versions.state.data.map((v) => ({ label: v.name, value: v.name })) : []),
  ];
  const fixVersion = version.value || undefined;

  // "Open plan" from the issue panel arrives with the tab name as the page sub-path.
  useEffect(() => {
    view
      .createHistory()
      .then((h) => {
        const i = TABS.indexOf(h.location.pathname.replace(/^\//, '').split('/')[0] as (typeof TABS)[number]);
        if (i >= 0) setTab(i);
      })
      .catch(() => undefined);
  }, []);

  const panel = (i: number) => (
    <TabPanel>
      <Box xcss={panelStyle}>
        {tab === i ? (
          [
            <ReadinessTab key="r" projectKey={projectKey} fixVersion={fixVersion} />,
            <ChangesTab key="c" projectKey={projectKey} fixVersion={fixVersion} />,
            <PlanTab key="p" projectKey={projectKey} fixVersion={fixVersion} />,
            <AuditTab key="a" projectKey={projectKey} />,
          ][i]
        ) : null}
      </Box>
    </TabPanel>
  );

  return (
    <Box padding="space.300">
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="end" shouldWrap rowSpace="space.150">
          <Stack space="space.050">
            <Heading size="large" as="h1">
              Tracewright
            </Heading>
            <Text color="color.text.subtle">{`Change impact and proof for ${projectKey}`}</Text>
          </Stack>
          <Inline space="space.300" alignBlock="end" shouldWrap>
            <SetupLink />
            <Box xcss={pickerStyle}>
              <Select<Option>
                inputId="tw-version"
                aria-label="Fix version"
                options={options}
                value={version}
                onChange={(v) => setVersion(v ?? ALL)}
                isSearchable={false}
              />
            </Box>
          </Inline>
        </Inline>
        <Tabs id="tw-project-tabs" selected={tab} onChange={setTab}>
          <TabList>
            <Tab>Readiness</Tab>
            <Tab>Changes</Tab>
            <Tab>Plan</Tab>
            <Tab>Audit</Tab>
          </TabList>
          {panel(0)}
          {panel(1)}
          {panel(2)}
          {panel(3)}
        </Tabs>
      </Stack>
    </Box>
  );
}
