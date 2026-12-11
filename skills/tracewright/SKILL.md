---
name: tracewright
description: Check safety traceability in Jira before and after changing a requirement, through the read-only Tracewright MCP tools. Use when an agent is about to edit a requirement, hazard, risk control or test in a Jira project traced by Tracewright, or code or documents that implement one; when asked what a change left unproven; and when asked whether a release is ready.
---

# Tracewright: check before you change a requirement

Tracewright is a Forge app for Jira. It sorts every edit to a traced issue by fixed rules: an editorial change (spelling, format) or a semantic one (a number, a unit, a modal verb such as "shall", a negation). After a semantic change it marks the links around the item **suspect**. A link becomes **proven** again only when a passing test run for the current text arrives, or when a person other than the author confirms it. No tool here can mark anything proven, and no language model decides what is proven.

## Connect

Point an MCP client at `https://mcp.atlassian.com/forge/5958ea93-dc3e-428e-8277-5355c65141c9` and sign in with the Atlassian account. An organisation admin must first switch the tools on: admin.atlassian.com, Apps, Sites, the site, Connected apps, Tracewright.

- Claude Code: `claude mcp add --transport http tracewright https://mcp.atlassian.com/forge/5958ea93-dc3e-428e-8277-5355c65141c9`, then `/mcp`.

Answers are filtered by the signed-in user's Jira permissions. Items they cannot see come back as hidden, with a count.

## Tools (all read-only)

| Tool | Input | Use it to |
|---|---|---|
| `check-proposed-edit` | `issueKey`, `proposedSummary` and/or `proposedDescription` | Before an edit: learn whether it is editorial or semantic, its risk (high, or low when only words changed; a low change still needs proof) and which links it would leave unproven. Saves nothing |
| `explain-trace` | `issueKey` | See the chain from hazard to test around one item, each link's state, and what proves it |
| `get-impact-cone` | `issueKey` | See what the latest semantic change to an item left suspect, and what it exposes beyond |
| `list-open-proof` | `projectKey`, optional `fixVersion` | List suspect, failed and unproven links and coverage gaps |
| `get-release-readiness` | `projectKey`, optional `fixVersion` | Get the percentage of proven links, the gate and the blockers |
| `plan-reverification` | `projectKey`, optional `fixVersion`, `issueKey` | Get the tests to re-run and the links to re-confirm, with suggested owners |

On a development install, each tool name carries a `_development` suffix.

## Workflow

1. **Before editing a traced item**, call `check-proposed-edit` with the new text. Tell the user whether the edit is editorial or semantic, its risk, and which links it would leave unproven. A high-risk edit (a number, unit, limit, shall/must, negation, condition or protected term) needs the item owner's agreement before you make it. Before changing code that implements an item, call `explain-trace` on it and tell the user which hazards, risk controls, requirements and tests depend on it.
2. **Make the edit only if the user still wants it.** A spelling or format fix creates no work. A changed number, unit, comparator, modal verb or negation does.
3. **After a semantic edit**, call `get-impact-cone` on the item and `plan-reverification` for the project. Report the suspect links and the plan, quoting issue keys exactly as returned.
4. **Before saying a release is ready**, call `get-release-readiness`. Quote the percentage and the gate as returned, with the blockers.

## Rules

- Never say a link is proven, or a release is ready, unless a tool answer says so.
- Never suggest clearing a suspect link by hand. It clears only with a passing test run for the current text, or a confirmation by someone other than the person who made the change.
- Quote figures and issue keys exactly as the tools return them. Do not round, estimate or invent any.
- Tracewright supports a quality system. It does not make a product meet a regulation and it is not a qualified tool, so do not present its answers as compliance evidence.
