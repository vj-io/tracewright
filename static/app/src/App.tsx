// Status: run locally
// One Custom UI app for four Jira surfaces: it routes on the Forge module key.
import { useEffect, useState } from 'react';
import { view } from '@forge/bridge';
import { Box } from '@atlaskit/primitives';
import Spinner from '@atlaskit/spinner';
import { ErrorState } from './components/states';
import { IssuePanel } from './panel/IssuePanel';
import { IssueStatus } from './panel/IssueStatus';
import { ProjectPage } from './project/ProjectPage';
import { SetupPage } from './setup/SetupPage';

type Context = { moduleKey: string; extension: { issue?: { key: string }; project?: { key: string } } };

export function App() {
  const [ctx, setCtx] = useState<Context | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    view.getContext().then(
      (c) => setCtx(c as Context),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  if (error) return <ErrorState error={{ code: 'INTERNAL', message: `Jira did not give Tracewright its context: ${error}` }} />;
  if (!ctx)
    return (
      <Box padding="space.200">
        <Spinner size="medium" label="Loading Tracewright" />
      </Box>
    );
  const issueKey = ctx.extension.issue?.key;
  const projectKey = ctx.extension.project?.key;
  if (ctx.moduleKey === 'tw-proof-panel' && issueKey && projectKey)
    return <IssuePanel issueKey={issueKey} projectKey={projectKey} />;
  if (ctx.moduleKey === 'tw-issue-status' && issueKey) return <IssueStatus issueKey={issueKey} />;
  if (ctx.moduleKey === 'tw-release-page' && projectKey) return <ProjectPage projectKey={projectKey} />;
  if (ctx.moduleKey === 'tw-setup-page') return <SetupPage />;
  return <ErrorState error={{ code: 'NOT_FOUND', message: `Tracewright has no view for the module ${ctx.moduleKey}.` }} />;
}
