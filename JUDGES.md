# Tracewright: install and testing instructions for judges

**You need:** a Jira Cloud site where you are a site admin, and permission to create projects (or an existing software project). For the Teamwork Graph write step and the MCP step you also need to be an organisation admin (they are switched on in admin.atlassian.com). Rovo and MCP are optional, and Rovo is not on every site: if Rovo chat does not list Tracewright Assessor, skip step 8. Steps 1 to 6 work without them.

**Time:** about 20 minutes for steps 1 to 6, much of it waiting about 20 seconds after each edit or run. **Quick look** (about 15 minutes): steps 1, 2, 3, 5, 6.1 to 6.3 and 6.7 show the core idea: one changed number, the six links it leaves unproven, why re-running an old test does not clear them, and why the person who made the change cannot clear them either.

All data in the demo is fictional. Tracewright supports a quality system; it does not replace it.

## 1. Install

1. Open the installation link: https://developer.atlassian.com/console/install/5958ea93-dc3e-428e-8277-5355c65141c9?signature=AYABePEXlv4FIPpQAN6mzKZnGbgAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB2gMwofTb67fVo5g7evmqPAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJvbZnAZEWqvEm8MowIBEIA7%2Fuaf1MYz1Dr%2Fa41JMtHnV9wbeBv9dZPdWpfT0rA3WWIHk1Xq%2FjJiF4vNIUFH3nKGQ8eDm813J5pEdkgAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFIPrL4pW95uEFODlY5IBNVAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMfLdrXrY562spfk21AgEQgDsnwujulaWqOpFO8fPqep7tQaCpmK16jUxo9GbR9kBoYI8DTIjosBOH5yJB0zeUfftBVus8w3hapQQbaAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbv6j8gZF%2F8QVu6K%2BoDRU7MAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAyESHmcjdzXOkd2f4ICARCAOwkPdnBpPdcljUNrmww0FhewzdVnJ8D1e4D6KfQn5frqb3%2B0QESU9L%2BHBBr1uWFi6WwuESvD5IuX80yDAgAAAAAMAAAQAAAAAAAAAAAAAAAAADCSNy3gxS4dXn7TGwOeBTz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKvaNAl5TYkgWDX%2BM6JoOOAJBaq2VsEKAt7UMdhb4F4H3icqhuBiUK5ezJ3%2FSv3UbMXsfgHRZO7ukPJ9L2pY8lCTsk%3D&product=jira (app id `ari:cloud:ecosystem::app/5958ea93-dc3e-428e-8277-5355c65141c9`).
2. Choose your site and Jira, review the permissions and install.
3. Wait about a minute. The app creates its database on first install. If a screen says "Tracewright is finishing setup", wait and press Retry.

## 2. Load the demo project

1. In Jira, open **Settings** (gear icon) and choose **Marketplace apps**. In the left menu, under **Apps**, choose **Tracewright setup**. If the left menu has no **Apps** section, choose **Marketplace apps** in the **Switch settings** menu above it. (Later, the **Setup** link at the top right of any project's Tracewright page opens the same page.)
2. In the **Demo data** card press **Load VX-200 demo**, then confirm **Create project VENT**.
3. Wait for the green message "VENT: 23 issues created". The card shows progress ("Creating n of 23") while it runs. The demo's nine bench runs are processed before the message appears, so the demo is complete when you see it.
4. If your site does not let you create projects, press **Use an existing project instead**, pick a software project and confirm. The card then lists which issue keys stand for R1, T1 and so on. The steps below use the keys of a fresh VENT project; in another project read the keys from that list. In a project Tracewright did not create, **Open** may land on a missing page until you add the Tracewright view to the project's tabs (the **+** after them, under Apps).

The demo is a small ventilator software project: 3 hazards, 4 risk controls, 7 requirements and 9 tests, linked, with a passing bench run on every test.

## 3. See the starting point

1. Open the VENT project and choose **Tracewright** in the project navigation.
2. On the **Readiness** tab the figure is **95%** and the gate reads "Not ready: 1 open". The open item is a coverage gap: requirement VENT-14 has no test. (If it reads lower, a note above the blockers says how many bench runs are still being processed; reload after a minute.)

## 4. An edit that does not matter

1. Open **VENT-13**. Its description contains the typo "adjustible".
2. Correct it to "adjustable" and save.
3. In the Tracewright panel on the issue, the message reads **Editorial change: spelling. No links affected.** Readiness stays at 95%. (If the panel is not visible, open the issue's apps or panels menu and choose Tracewright.)

## 5. An edit that does matter

1. Open **VENT-8** ("Apnoea alarm delay").
2. In the description change **20 s** to **10 s** and save. The alarm must now sound twice as fast, so tests that showed 20 seconds say nothing about 10.
3. The panel shows "Recomputing after your edit…", then a banner: **High risk**, **Semantic change** by your name, **number 20 → 10**, **6 links suspect**. High risk means a number, unit, limit, shall/must, negation, condition, direction or protected term changed. Each suspect link's Evidence column reads **Needs proof for VENT-8 revision 2**. **Show the edit** on the banner opens the text before and after. Below it a diagram, the impact cone, shows what the change reaches: the risk control and the hazard above, the derived requirements and the tests below. "Show as list" gives the same content as text. Wait: about 15 seconds on a live site.
4. On the issue, a comment appears whose first line is a heading, **Change impact record for VENT-8**. It lists the change, the suspect links, the exposed items and a plan.
5. On the project's Tracewright page, **Readiness** now reads **70%**. The **Changes** tab lists both edits with their rules; the number change is ranked **High risk**.
6. Optional, 1 minute: open **VENT-14** and change "record" to "store" in its description. It is flagged too, but the **Changes** tab marks it **Words changed** (no number, unit, limit or protected term changed) and lists it after the number change. It is still a change in meaning and its links would still need proof; the mark only orders the list. VENT-14 has no links, so the readiness figures below do not move.

## 6. Prove it again

1. Go to **Tracewright setup**, **Evidence bench** card, **Simulate bench run**.
2. First, a re-run nobody updated: choose test **VENT-15**, result **Pass**, **What the bench tested**: **Text the test was written for**, press **Post run** and confirm. After about 20 seconds VENT-8's panel still reads **Needs proof for VENT-8 revision 2** on that link: VENT-15 was written for the 20 s text, so passing it again proves nothing about 10 s. Readiness stays at **70%**.
3. Now a run of the new text: choose **VENT-15**, **Pass**, **Current text** (the bench names revision 2, as a real bench does with `covers`), post and confirm. Do the same for **VENT-16** (Pass). Then **VENT-22**, result **Fail**.
4. After about 20 seconds Readiness reads **75%**. The links of VENT-15 and VENT-16 read Proven without anyone clearing a flag, and their evidence reads **Run (simulated from Setup)**: simulated runs are accepted only in the demo project. The two links of VENT-22 read Failed. Test links have no **Confirm link** button (the column reads "Needs a passing run"): only a passing run proves a test link, never a note.
5. Post **VENT-22**, **Pass**, **Current text**. Readiness reads **83%**.
6. On the project page open the **Plan** tab. Three **Re-confirm** rows remain: design links that need a person. On a site where you are the only user, their reviewer column reads "No candidate is independent of the change author. Choose a reviewer by hand." (Optional: **Create tasks** makes one Jira task per row that has none, labelled `tracewright-reverify`.)
7. Open **VENT-8**. On a suspect design link press **Confirm link**, type a note under "Note (required)" and confirm. Tracewright refuses: **You made the change that put this link in question. Someone else must confirm it.** This is the independence rule.
8. **Recommended:** invite a second user (Jira's Free plan includes up to 10 users: **Settings**, **User management**, **Invite users**), then have them open VENT-8 and press **Confirm link** with a note on each of the three links. They are accepted, because that person did not make the change. If you cannot add a user, turn the rule off instead: **Tracewright setup**, **Trace model** card, switch **Require an independent reviewer** off and confirm, then confirm the three links yourself. The switch is recorded in the audit log.
9. Readiness returns to **95%**. The gate still reads "Not ready: 1 open", because VENT-14 has no test. The **Audit** tab lists every step.

The readiness figures across the steps are 95, 95, 70, 75, 83 and 95 percent.

### Posting evidence from outside Jira

1. In the **Evidence bench** card press **Rotate token** and confirm. The new token is shown once; copy it. The card keeps only its hash.
2. The card shows the ingest URL and a **Sample call** (`curl`) with `<your token>` as a placeholder. Press **Copy command**, replace `<your token>` with the token, and run it. It posts a Pass for the first demo test (VENT-15). The reply is `{"accepted":1,"rejected":[]}`.
3. To post other runs, change `testKey` and `result` in the body, and give each run a new `externalRunId`. Resending the same `externalRunId` for a test is accepted and ignored.
4. A run proves a changed requirement only when it covers the new text. After step 5, a run of VENT-15 with no `covers` leaves its link reading **Needs proof for VENT-8 revision 2**, because VENT-15 itself was not updated after VENT-8 changed: re-running an unchanged test is not proof of new text. Add `"covers": {"VENT-8": 2}` to the run (the bench declares it tested revision 2) and post it with a new `externalRunId`: the link turns Proven. Updating VENT-15's description for the new limit and running it again works too, if the update is made by someone other than the person who changed VENT-8 (or the independence rule is off): the author of a change cannot re-prove it by editing the test.

## 7. Optional: Teamwork Graph

**Reading.** The Plan tab asks Teamwork Graph for the team linked to the VENT space. With a team, a banner reads "Reviewers suggested from team <name> (Teamwork Graph)." and the Suggested owner column shows team members other than you. Without one, it reads the teams of the project lead instead and names them; if the lead has none either, the banner reads "No team is linked to this space. Suggesting item owners." To link a team: in Jira, click the people icon next to the space name and use **Link contributing teams**, or in Teams open the team, then Team links, +, Jira, and pick the space. Status in the submitted build: checked live on 2026-12-11: with team VX-200 Verification linked to the space, the banner read "Reviewers suggested from team VX-200 Verification (Teamwork Graph).".

**Writing.**

1. Open admin.atlassian.com, then Apps, Sites, your site, Connected apps, Connections.
2. Choose **Tracewright Evidence** and Connect.
3. In **Tracewright setup**, **Teamwork Graph** card, the write status reads Connected. Switch on **Publish evidence to Teamwork Graph** for project VENT and confirm. Published evidence is visible to your Atlassian workspace and holds only test keys, results and run summaries.
4. Post another bench run. The card shows Accepted, Rejected and Pending counts. On a site with Rovo, search Rovo Search for "Verification run" and a test key such as VENT-15. Status in the submitted build: built and unit-tested; not run on a live site, because connecting the connector publishes to the whole workspace.

## 8. Optional: Rovo agent

On a site with Rovo, open Rovo chat, choose **Tracewright Assessor** and ask "What did the last change to VENT-8 leave unproven?" or "Is release 2.4.0 of VENT ready?". The answer carries the figures of the project page and cites issue keys. Ask "What would changing VENT-8 to 5 seconds leave unproven?": the agent checks the proposed text before anyone edits, answers semantic and high risk, and names the links the edit would leave unproven. The agent lists the tasks it will create and asks you to confirm before it creates any. Status in the submitted build: checked live on 2026-12-11 on the development install; the agent answered both questions with the figures of the project page.

## 9. Optional: MCP

1. As an organisation admin, in admin.atlassian.com, Apps, Sites, your site, Connected apps, **Tracewright**, switch on the six tools.
2. Point an MCP client at `https://mcp.atlassian.com/forge/5958ea93-dc3e-428e-8277-5355c65141c9` and sign in.
   Claude Code: `claude mcp add --transport http tracewright https://mcp.atlassian.com/forge/5958ea93-dc3e-428e-8277-5355c65141c9`, then run `/mcp` in Claude Code and sign in.
   VS Code (`.vscode/mcp.json`): `{"servers": {"tracewright": {"type": "http", "url": "https://mcp.atlassian.com/forge/5958ea93-dc3e-428e-8277-5355c65141c9"}}}`.
   Any client that supports remote MCP servers with OAuth works the same way.
3. Call the tool whose name starts with `get-release-readiness` with `projectKey` VENT and `fixVersion` 2.4.0. Then call the one that starts with `check-proposed-edit` with `issueKey` VENT-8 and a `proposedDescription` that changes 10 s to 5 s: it answers semantic and high risk, names the links the edit would leave unproven, and saves nothing. On the development install every tool name ends in `_development`; the production install's names were not listed live.

All six tools read stored results and write nothing. Status in the submitted build: checked live on 2026-12-11 with a minimal MCP client (OAuth 2.1, dynamic client registration, PKCE): tools/list returned the five tools the build had then (a development install adds the suffix `_development` to each name; `check-proposed-edit` was added later and was checked through the Rovo agent, not yet over MCP) and get-release-readiness for VENT 2.4.0 returned 95%, not ready, 1 coverage gap (VENT-14).

## If something looks wrong

| You see | Do this |
|---|---|
| "Tracewright is finishing setup" (SETUP_PENDING) | The database is still being created on first open. The page checks again every 5 seconds. Wait a minute, press Retry or reload. |
| "Jira is busy" (rate limiting) | Tracewright tries again in 10 seconds and nothing is lost. If it persists, wait a minute and reload. |
| No Tracewright panel on an issue | Open the issue's apps or panels menu and choose Tracewright. |
| "This issue is not part of the trace model" | The issue has no kind label. Demo issues have one; your own need `tw-requirement`, `tw-hazard`, `tw-control` or `tw-test`, or a matching issue type. To use your own labels or issue types, use **Edit mapping** on the **Trace model** card, then **Re-index project**. |
| Numbers differ from the ones above | In **Tracewright setup**, **Trace model** card, **Re-index a project**, choose the project, press **Re-index project** and confirm. Wait a few minutes and reload. |
| The demo will not load because issue linking is off | Turn on issue linking in Jira settings, Issues, Issue linking, then load again. |
| The demo will not load because project creation is not allowed | Use **Use an existing project instead**. |

To remove the demo, delete the VENT project in Jira and uninstall the app.
