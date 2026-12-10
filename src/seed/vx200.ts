// Status: generated, not run
// The VX-200 demo data as a module, so the seeder needs no file access at runtime.
// test/fixtures/vx200.json is the source: test/backend/seed.test.ts fails if the two differ.
import type { Kind } from '../shared/types';

export type SeedArtifact = {
  ref: string;
  kind: Kind;
  summary: string;
  description: string;
  severity: 1 | 2 | 3 | null;
  fixVersion: string | null;
};
export type SeedLink = { dependent: string; dependedOn: string; type: string };
export type SeedRun = { test: string; result: 'pass' | 'fail'; runAt: string; externalRunId: string };
export type SeedData = {
  note: string;
  project: { key: string; name: string };
  fixVersion: string;
  kindLabels: Record<Kind, string>;
  severityLabels: Record<'1' | '2' | '3', string>;
  artifacts: SeedArtifact[];
  links: SeedLink[];
  evidence: SeedRun[];
};

export const VX200: SeedData = {
  "note": "Fictional data for the VX-200 ventilator demo. Not real device requirements.",
  "project": {
    "key": "VENT",
    "name": "VX-200 Ventilator Software"
  },
  "fixVersion": "2.4.0",
  "kindLabels": {
    "requirement": "tw-requirement",
    "hazard": "tw-hazard",
    "control": "tw-control",
    "test": "tw-test"
  },
  "severityLabels": {
    "1": "tw-sev-1",
    "2": "tw-sev-2",
    "3": "tw-sev-3"
  },
  "artifacts": [
    {
      "ref": "H1",
      "kind": "hazard",
      "summary": "HAZ: Undetected apnoea leads to hypoxia",
      "description": "A patient stops breathing and the ventilator does not alert staff in time.",
      "severity": 3,
      "fixVersion": null
    },
    {
      "ref": "H2",
      "kind": "hazard",
      "summary": "HAZ: Excessive airway pressure causes barotrauma",
      "description": "Airway pressure rises above the safe limit and injures the lung.",
      "severity": 3,
      "fixVersion": null
    },
    {
      "ref": "H3",
      "kind": "hazard",
      "summary": "HAZ: Alarm not heard in a noisy ward",
      "description": "An alarm sounds but staff do not hear it over ambient noise.",
      "severity": 2,
      "fixVersion": null
    },
    {
      "ref": "C1",
      "kind": "control",
      "summary": "RC: High-priority apnoea alarm",
      "description": "Detect absence of breath and raise a high-priority alarm.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "C2",
      "kind": "control",
      "summary": "RC: Pressure relief at the upper limit",
      "description": "Limit peak airway pressure and vent excess pressure.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "C3",
      "kind": "control",
      "summary": "RC: Alarm volume floor",
      "description": "Prevent the alarm volume from being set too low to hear.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "C4",
      "kind": "control",
      "summary": "RC: Backup ventilation on apnoea",
      "description": "Start mandatory backup breaths when apnoea is detected.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "R1",
      "kind": "requirement",
      "summary": "REQ: Apnoea alarm delay",
      "description": "The ventilator shall raise a high-priority apnoea alarm within 20 s of the last detected breath.",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "R2",
      "kind": "requirement",
      "summary": "REQ: Apnoea alarm indication",
      "description": "The apnoea alarm shall be both audible and visual.",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "R3",
      "kind": "requirement",
      "summary": "REQ: Backup ventilation start",
      "description": "The ventilator shall start backup ventilation within 5 s of the apnoea alarm.",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "R4",
      "kind": "requirement",
      "summary": "REQ: Peak airway pressure limit",
      "description": "Peak airway pressure shall not exceed 40 cmH2O.",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "R5",
      "kind": "requirement",
      "summary": "REQ: Relief valve response",
      "description": "The pressure relief valve shall open within 100 ms when the pressure limit is exceeded.",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "R6",
      "kind": "requirement",
      "summary": "REQ: Alarm volume floor",
      "description": "Alarm volume shall not be adjustible below 45 dB(A).",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "R7",
      "kind": "requirement",
      "summary": "REQ: Alarm event log",
      "description": "The event log shall record every alarm with a timestamp.",
      "severity": null,
      "fixVersion": "2.4.0"
    },
    {
      "ref": "T1",
      "kind": "test",
      "summary": "TEST: Apnoea alarm timing at 12 breaths/min",
      "description": "Stop simulated breathing at 12 breaths/min and measure time to alarm.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T2",
      "kind": "test",
      "summary": "TEST: Apnoea alarm timing at sensor disconnect",
      "description": "Disconnect the flow sensor and measure time to alarm.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T3",
      "kind": "test",
      "summary": "TEST: Apnoea alarm audio and visual indication",
      "description": "Confirm the alarm tone and the on-screen banner both appear.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T4",
      "kind": "test",
      "summary": "TEST: Backup ventilation start latency",
      "description": "Measure time from alarm to first backup breath.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T5",
      "kind": "test",
      "summary": "TEST: Peak pressure limit under occlusion",
      "description": "Occlude the circuit and record peak pressure.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T6",
      "kind": "test",
      "summary": "TEST: Relief valve opening time",
      "description": "Step pressure above the limit and time the valve.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T7",
      "kind": "test",
      "summary": "TEST: Alarm volume floor",
      "description": "Attempt to set the volume below the floor and measure output.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T8",
      "kind": "test",
      "summary": "TEST: Apnoea response end to end",
      "description": "Integration run: apnoea, alarm, then backup ventilation.",
      "severity": null,
      "fixVersion": null
    },
    {
      "ref": "T9",
      "kind": "test",
      "summary": "TEST: Pressure limit regression suite",
      "description": "Regression run over pressure limit and relief valve cases.",
      "severity": null,
      "fixVersion": null
    }
  ],
  "links": [
    {
      "dependent": "C1",
      "dependedOn": "H1",
      "type": "mitigates"
    },
    {
      "dependent": "C2",
      "dependedOn": "H2",
      "type": "mitigates"
    },
    {
      "dependent": "C3",
      "dependedOn": "H3",
      "type": "mitigates"
    },
    {
      "dependent": "C4",
      "dependedOn": "H1",
      "type": "mitigates"
    },
    {
      "dependent": "R1",
      "dependedOn": "C1",
      "type": "implements"
    },
    {
      "dependent": "R2",
      "dependedOn": "C1",
      "type": "implements"
    },
    {
      "dependent": "R3",
      "dependedOn": "C4",
      "type": "implements"
    },
    {
      "dependent": "R4",
      "dependedOn": "C2",
      "type": "implements"
    },
    {
      "dependent": "R5",
      "dependedOn": "C2",
      "type": "implements"
    },
    {
      "dependent": "R6",
      "dependedOn": "C3",
      "type": "implements"
    },
    {
      "dependent": "R2",
      "dependedOn": "R1",
      "type": "derives"
    },
    {
      "dependent": "R3",
      "dependedOn": "R1",
      "type": "derives"
    },
    {
      "dependent": "T1",
      "dependedOn": "R1",
      "type": "verifies"
    },
    {
      "dependent": "T2",
      "dependedOn": "R1",
      "type": "verifies"
    },
    {
      "dependent": "T3",
      "dependedOn": "R2",
      "type": "verifies"
    },
    {
      "dependent": "T4",
      "dependedOn": "R3",
      "type": "verifies"
    },
    {
      "dependent": "T5",
      "dependedOn": "R4",
      "type": "verifies"
    },
    {
      "dependent": "T6",
      "dependedOn": "R5",
      "type": "verifies"
    },
    {
      "dependent": "T7",
      "dependedOn": "R6",
      "type": "verifies"
    },
    {
      "dependent": "T8",
      "dependedOn": "R1",
      "type": "verifies"
    },
    {
      "dependent": "T8",
      "dependedOn": "R3",
      "type": "verifies"
    },
    {
      "dependent": "T9",
      "dependedOn": "R4",
      "type": "verifies"
    },
    {
      "dependent": "T9",
      "dependedOn": "R5",
      "type": "verifies"
    }
  ],
  "evidence": [
    {
      "test": "T1",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0001"
    },
    {
      "test": "T2",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0002"
    },
    {
      "test": "T3",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0003"
    },
    {
      "test": "T4",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0004"
    },
    {
      "test": "T5",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0005"
    },
    {
      "test": "T6",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0006"
    },
    {
      "test": "T7",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0007"
    },
    {
      "test": "T8",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0008"
    },
    {
      "test": "T9",
      "result": "pass",
      "runAt": "2026-11-20T09:00:00Z",
      "externalRunId": "bench-2026-11-20-0009"
    }
  ]
};
