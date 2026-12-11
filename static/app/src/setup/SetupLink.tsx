// Status: run locally
// "Setup" on the project page: opens the admin page (tw-setup-page) at the address built from the bridge context.
import { useEffect, useId, useState } from 'react';
import { view } from '@forge/bridge';
import { Stack, Text } from '@atlaskit/primitives';
import { openSitePath, setupPath } from '../api';

export const SETUP_FALLBACK = 'Setup: Jira settings > Marketplace apps > Tracewright';
export const SETUP_HELP = 'Only Jira site admins can open the Setup page.';

export function SetupLink() {
  const helpId = useId();
  // undefined while the context loads; null when it lacks the ids.
  const [target, setTarget] = useState<{ path: string; href: string } | null>();
  useEffect(() => {
    view
      .getContext()
      .then((c) => {
        const path = setupPath(c);
        setTarget(path ? { path, href: `${c.siteUrl}${path}` } : null);
      })
      .catch(() => setTarget(null));
  }, []);
  if (target === undefined) return null;
  return (
    <Stack space="space.025">
      {target ? (
        <a
          href={target.href}
          aria-describedby={helpId}
          onClick={(e) => {
            e.preventDefault();
            openSitePath(target.path);
          }}
        >
          Setup
        </a>
      ) : (
        <Text>{SETUP_FALLBACK}</Text>
      )}
      <Text size="small" color="color.text.subtle" id={helpId}>
        {SETUP_HELP}
      </Text>
    </Stack>
  );
}
