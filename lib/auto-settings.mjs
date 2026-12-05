export const AUTO_SETTINGS_DEFAULTS = Object.freeze({
  stopLoss: 999,
  profitTarget: 100,
  multiplier: 2
});

export function parseAutoSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const stopLoss = Number(input.stopLoss);
  const profitTarget = Number(input.profitTarget);
  const multiplier = Number(input.multiplier);
  if (!Number.isFinite(stopLoss) || stopLoss < 1 || stopLoss > 1000000) return null;
  if (!Number.isFinite(profitTarget) || profitTarget < 1 || profitTarget > 1000000) return null;
  if (!Number.isInteger(multiplier) || multiplier < 2 || multiplier > 10) return null;
  return { stopLoss, profitTarget, multiplier };
}
