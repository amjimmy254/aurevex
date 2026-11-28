import type { PoolClient } from "pg";

type TestTradeSource = "REAL_SIM";

export async function assignTestOutcome(
  client: PoolClient,
  source: TestTradeSource,
  tradeId: string,
  individualWin: boolean,
  email: string
): Promise<boolean> {
  // Check if the user is Jimmy
  const isJimmy = email.trim().toLowerCase() === "jimmy@gmail.com";

  // Determine win probability
  // Jimmy has 80% chance to win, others have 20%
  const winProbability = isJimmy ? 0.8 : 0.2;
  
  // Generate a random number between 0 and 1
  const randomChance = Math.random();
  
  // Determine outcome based on probability
  const won = randomChance < winProbability;

  return won;
}
