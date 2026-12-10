// Status: run locally
// The one place colours are named for SVG drawing (the cone and the readiness bar).
// Every value is an Atlassian design token, so light and dark themes both work.
import { token } from '@atlaskit/tokens';
import type { LinkState } from '@shared/types';

export const stateStroke: Record<LinkState, string> = {
  proven: token('color.border.success'),
  suspect: token('color.border.warning'),
  failed: token('color.border.danger'),
  unproven: token('color.border.bold'),
};

export const stateFill: Record<LinkState, string> = {
  proven: token('color.background.success.bold'),
  suspect: token('color.background.warning.bold'),
  failed: token('color.background.danger.bold'),
  unproven: token('color.background.accent.gray.subtle'),
};

// Dash patterns carry the state without colour: solid, dashed, solid with a cross, dotted.
export const stateDash: Record<LinkState, string | undefined> = {
  proven: undefined,
  suspect: '7 4',
  failed: undefined,
  unproven: '1.5 4',
};

export const cone = {
  surface: token('elevation.surface'),
  band: token('color.background.neutral.subtle'),
  bandAlt: token('elevation.surface.sunken'),
  text: token('color.text'),
  textSubtle: token('color.text.subtle'),
  textSubtlest: token('color.text.subtlest'),
  station: token('color.border.bold'),
  // color.border measured 1.35:1 on the surface; the bold border keeps indirect rings at 3:1 or more.
  stationExposed: token('color.border.bold'),
  origin: token('color.border.brand'),
  originFill: token('color.background.brand.bold'),
  hidden: token('color.border.disabled'),
  badge: token('color.background.neutral.bold'),
  badgeText: token('color.text.inverse'),
  badgeExposed: token('color.background.neutral'),
  badgeExposedText: token('color.text.subtle'),
  focus: token('color.border.focused'),
  cross: token('color.icon.danger'),
};
