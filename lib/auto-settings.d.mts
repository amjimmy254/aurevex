export const AUTO_SETTINGS_DEFAULTS: Readonly<{
  stopLoss: number;
  profitTarget: number;
  multiplier: number;
}>;

export function parseAutoSettings(input: unknown): {
  stopLoss: number;
  profitTarget: number;
  multiplier: number;
} | null;
