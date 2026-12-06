import { db } from "@/lib/db";

export type AccountMode = "REAL" | "DEMO";

export async function getSelectedAccountMode(userId: string): Promise<AccountMode> {
  const result = await db.query(
    `SELECT selected_mode
     FROM public.user_account_modes
     WHERE user_id = $1
     LIMIT 1`,
    [userId]
  );

  const mode = result.rows[0]?.selected_mode;
  return mode === "DEMO" ? "DEMO" : "REAL";
}
