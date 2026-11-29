import type { PoolClient } from "pg";

type TestTradeSource = "REAL_SIM" | "PALPLUSS_REAL";

export async function assignTestOutcome(
  client: PoolClient,
  source: TestTradeSource,
  tradeId: string,
  individualWin: boolean,
  email: string
): Promise<boolean> {
  // 1. Check if the user is Jimmy
  const isJimmy = email.trim().toLowerCase() === "jimmy@gmail.com";

  // 2. Determine win probability based on user
  // Jimmy gets 80% chance, everyone else gets 20%
  const winProbability = isJimmy ? 0.8 : 0.2;

  // 3. Generate random outcome
  const randomChance = Math.random();
  const won = randomChance < winProbability;

  // 4. Update the database with the result
  await client.query(
    `UPDATE trades 
     SET status = $1, payout = CASE WHEN $2 THEN 1.9 ELSE 0 END 
     WHERE id = $3`,
    [won ? "WON" : "LOST", won ? true : false, tradeId]
  );

  return won;
}
