"use client";

import { useEffect, useState } from "react";
type Withdrawal = {
  id: string;
  user_id: string;
  email: string;
  display_name: string;
  amount: string;
  requested_amount: string | number | null;
  fee_amount: string | number | null;
  net_payout_amount: string | number | null;
  currency: string;
  status: string;
  phone: string | null;
  created_at: string;
  reserved_balance: string | null;
  is_frozen: boolean | null;
  reversal_due: string | null;
};

type ProviderMatch = {
  transactionId: string;
  status: string;
  type: string;
  amount: number;
  currency: string;
};

type ProviderReconciliationRow = {
  id: string;
  reference?: string;
  localStatus: string;
  ledgerStatus: string;
  matchStatus: string;
  grossAmountKES?: number;
  feeKES?: number | null;
  providerPayoutKES?: number;
  requestedAmountKES?: number | null;
  candidates: ProviderMatch[];
};

type ProviderReconciliation = {
  readOnly: boolean;
  serviceWalletBalance: {
    availableBalance: number;
    ledgerBalance: number;
    currency: string;
    updatedAt: string | null;
  } | null;
  serviceWalletBalanceError: string | null;
  paginationComplete: { stk: boolean; b2c: boolean };
  summary: {
    depositsChecked: number;
    withdrawalsChecked: number;
    depositMatches: number;
    withdrawalMatches: number;
  };
  deposits: ProviderReconciliationRow[];
  withdrawals: ProviderReconciliationRow[];
  legacyFeeRecords: {
    id: string;
    reference: string;
    status: string;
    ledger_status: string;
    requested_amount_cents: number | string;
    amount_cents: number | string;
    fee_cents: number | string | null;
    net_amount_cents: number | string | null;
    created_at: string;
  }[];
};

type AdminData = {
  stats: {
    total_users: number;
    administrators: number;
    demo_balance_total: string;
  };
  users: {
    id: string;
    email: string;
    display_name: string;
    role: string;
    created_at: string;
    demo_balance: string;
  }[];
};
type ActivityData = {
  stats: {
    total_trades: number;
    pending: number;
    won: number;
    lost: number;
    cancelled: number;
  };
  trades: {
    id: string;
    asset: string;
    direction: string;
    contract_type: string;
    contract_prediction: string | null;
    amount: string;
    status: string;
    simulated_result: string | null;
    created_at: string;
    settled_at: string | null;
    email: string;
    display_name: string;
  }[];
  transactions: {
    id: string;
    wallet_type: string;
    transaction_type: string;
    amount: string;
    note: string | null;
    created_at: string;
    email: string;
    display_name: string;
  }[];
};

export default function AdminPage() {
  const [data, setData] = useState<AdminData | null>(null);
  const [activity, setActivity] = useState<ActivityData | null>(null);
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [providerReconciliation, setProviderReconciliation] =
    useState<ProviderReconciliation | null>(null);
  const [providerReconciliationError, setProviderReconciliationError] = useState("");
  const [checkingProvider, setCheckingProvider] = useState(false);
const [withdrawalError, setWithdrawalError] = useState("");
const [reviewingId, setReviewingId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadDashboard() {
      try {
        const response = await fetch("/api/admin/overview", {
          credentials: "include",
          cache: "no-store",
        });

        const result = await response.json();

        if (!response.ok) {
          throw new Error(result.error || "Unable to access admin dashboard.");
        }

        setData(result);
        const activityResponse = await fetch("/api/admin/activity", {
  credentials: "include",
  cache: "no-store",
});

const activityResult = await activityResponse.json();

if (!activityResponse.ok) {
  throw new Error(activityResult.error || "Unable to load trading activity.");
}

setActivity(activityResult);
        const withdrawalResponse = await fetch(
  "/api/admin/palpluss-withdrawals",
  {
    credentials: "include",
    cache: "no-store",
  }
);

const withdrawalResult = await withdrawalResponse.json();

if (!withdrawalResponse.ok) {
  throw new Error(
    withdrawalResult.error || "Unable to load pending withdrawals."
  );
}

setWithdrawals(withdrawalResult.withdrawals || []);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Something went wrong."
        );
      } finally {
        setLoading(false);
      }
    }

    loadDashboard();
 }, []);

  async function inspectPalplussReconciliation() {
    setCheckingProvider(true);
    setProviderReconciliationError("");

    try {
      const response = await fetch("/api/admin/palpluss/reconcile", {
        credentials: "include",
        cache: "no-store"
      });
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Could not inspect PalPluss records.");
      }

      setProviderReconciliation(result);
    } catch (err) {
      setProviderReconciliationError(
        err instanceof Error ? err.message : "PalPluss reconciliation failed."
      );
    } finally {
      setCheckingProvider(false);
    }
  }

  async function rejectWithdrawal(withdrawalId: string) {
    const reason = window.prompt(
      "Enter the reason for rejecting this withdrawal (at least 5 characters):"
    );

    if (!reason || reason.trim().length < 5) {
      return;
    }

    const confirmed = window.confirm(
      "Reject this withdrawal and release the reserved funds back to the user's available balance?"
    );

    if (!confirmed) return;

    setReviewingId(withdrawalId);
    setWithdrawalError("");

    try {
      const response = await fetch(
        "/api/admin/palpluss-withdrawals/reject",
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            withdrawalId,
            reason: reason.trim(),
          }),
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Withdrawal rejection failed.");
      }

      const refreshResponse = await fetch(
        "/api/admin/palpluss-withdrawals",
        {
          credentials: "include",
          cache: "no-store",
        }
      );

      const refreshed = await refreshResponse.json();

      if (!refreshResponse.ok) {
        throw new Error(
          refreshed.error || "Could not refresh withdrawal requests."
        );
      }

      setWithdrawals(refreshed.withdrawals || []);
    } catch (err) {
      setWithdrawalError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setReviewingId("");
    }
  }

  return (
    <main className="min-h-screen bg-[#070b14] text-white p-5 md:p-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold tracking-[0.3em] text-cyan-400">
              AUREVEX
            </p>
            <h1 className="mt-2 text-3xl font-bold">Admin Dashboard</h1>
            <p className="mt-1 text-sm text-gray-400">
              Platform overview and user management
            </p>
          </div>

          <a
            href="/"
            className="rounded-lg border border-gray-700 px-4 py-2 text-sm hover:bg-gray-800"
          >
            Back to platform
          </a>
        </header>

        {loading && (
          <p className="text-gray-400">Loading administrator data...</p>
        )}

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-5 text-red-300">
            {error}
          </div>
        )}

        {data && (
          <>
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <StatCard
                title="Total users"
                value={data.stats.total_users}
              />
              <StatCard
                title="Administrators"
                value={data.stats.administrators}
              />
              <StatCard
                title="Total demo balance"
                value={Number(
                  data.stats.demo_balance_total
                ).toLocaleString()}
              />
            </section>

            <section className="mt-10">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-xl font-bold">Registered users</h2>
                <span className="text-sm text-gray-400">
                  Latest {data.users.length} accounts
                </span>
              </div>

              <div className="overflow-x-auto rounded-xl border border-gray-800">
                <table className="w-full min-w-[700px] text-left text-sm">
                  <thead className="bg-[#111827] text-gray-400">
                    <tr>
                      <th className="p-4">User</th>
                      <th className="p-4">Email</th>
                      <th className="p-4">Role</th>
                      <th className="p-4">Demo balance</th>
                      <th className="p-4">Joined</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.users.map((user) => (
                      <tr
                        key={user.id}
                        className="border-t border-gray-800"
                      >
                        <td className="p-4 font-medium">
                          {user.display_name || "Unnamed"}
                        </td>
                        <td className="p-4 text-gray-300">
                          {user.email}
                        </td>
                        <td className="p-4">
                          <span
                            className={
                              user.role === "ADMIN"
                                ? "rounded-full bg-cyan-500/15 px-3 py-1 text-cyan-300"
                                : "rounded-full bg-gray-700 px-3 py-1 text-gray-300"
                            }
                          >
                            {user.role}
                          </span>
                        </td>
                        <td className="p-4">
                          {Number(user.demo_balance).toLocaleString()}
                        </td>
                        <td className="p-4 text-gray-400">
                          {new Date(user.created_at).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {data.users.length === 0 && (
                  <p className="p-6 text-gray-400">No users found.</p>
                )}
              </div>
            </section>
         <section className="mt-10">
  <h2 className="mb-4 text-xl font-bold">
    Demo Trading Activity
  </h2>

  {activity ? (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          title="Total trades"
          value={activity.stats.total_trades}
        />
        <StatCard
          title="Pending"
          value={activity.stats.pending}
        />
        <StatCard
          title="Won"
          value={activity.stats.won}
        />
        <StatCard
          title="Lost"
          value={activity.stats.lost}
        />
        <StatCard
          title="Cancelled"
          value={activity.stats.cancelled}
        />
      </div>

      <h3 className="mt-8 mb-4 text-lg font-semibold">
        Recent Demo Trades
      </h3>

      <div className="overflow-x-auto rounded-xl border border-gray-800">
        <table className="w-full min-w-[800px] text-left text-sm">
          <thead className="bg-[#111827] text-gray-400">
            <tr>
              <th className="p-4">User</th>
              <th className="p-4">Asset</th>
              <th className="p-4">Direction</th>
              <th className="p-4">Amount</th>
              <th className="p-4">Status</th>
              <th className="p-4">Date</th>
            </tr>
          </thead>
          <tbody>
            {activity.trades.map((trade) => (
              <tr key={trade.id} className="border-t border-gray-800">
                <td className="p-4">
                  {trade.display_name || trade.email}
                </td>
                <td className="p-4">{trade.asset}</td>
                <td className="p-4">{trade.direction}</td>
                <td className="p-4">{Number(trade.amount).toLocaleString()}</td>
                <td className="p-4">{trade.status}</td>
                <td className="p-4 text-gray-400">
                  {new Date(trade.created_at).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {activity.trades.length === 0 && (
          <p className="p-5 text-gray-400">No demo trades found.</p>
        )}
      </div>

      <h3 className="mt-8 mb-4 text-lg font-semibold">
        Recent Demo Transactions
      </h3>

      <div className="overflow-x-auto rounded-xl border border-gray-800">
        <table className="w-full min-w-[700px] text-left text-sm">
          <thead className="bg-[#111827] text-gray-400">
            <tr>
              <th className="p-4">User</th>
              <th className="p-4">Type</th>
              <th className="p-4">Wallet</th>
              <th className="p-4">Amount</th>
              <th className="p-4">Date</th>
            </tr>
          </thead>
          <tbody>
            {activity.transactions.map((transaction) => (
              <tr key={transaction.id} className="border-t border-gray-800">
                <td className="p-4">
                  {transaction.display_name || transaction.email}
                </td>
                <td className="p-4">{transaction.transaction_type}</td>
                <td className="p-4">{transaction.wallet_type}</td>
                <td className="p-4">
                  {Number(transaction.amount).toLocaleString()}
                </td>
                <td className="p-4 text-gray-400">
                  {new Date(transaction.created_at).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {activity.transactions.length === 0 && (
          <p className="p-5 text-gray-400">No demo transactions found.</p>
        )}
      </div>
    </>
  ) : (
    <p className="text-gray-400">Loading trading activity...</p>
  )}
</section>
            <section className="mt-10 rounded-xl border border-cyan-900/60 bg-[#0d1726] p-5">
  <div className="flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 className="text-xl font-bold">PalPluss Provider Reconciliation</h2>
      <p className="mt-1 text-sm text-gray-400">
        Read-only comparison of pending AUREVEX records against PalPluss transactions
      </p>
    </div>
    <button
      type="button"
      onClick={inspectPalplussReconciliation}
      disabled={checkingProvider}
      className="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
    >
      {checkingProvider ? "Checking provider..." : "Check PalPluss records"}
    </button>
  </div>

  {providerReconciliationError && (
    <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
      {providerReconciliationError}
    </p>
  )}

  {providerReconciliation && (
    <>
      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg bg-black/20 p-3">
          <p className="text-xs text-gray-400">Service wallet available</p>
          <p className="mt-1 text-lg font-bold text-cyan-300">
            {providerReconciliation.serviceWalletBalance
              ? `${providerReconciliation.serviceWalletBalance.currency} ${providerReconciliation.serviceWalletBalance.availableBalance.toLocaleString()}`
              : "Unavailable"}
          </p>
          {providerReconciliation.serviceWalletBalanceError && (
            <p className="mt-1 text-xs text-yellow-300">
              {providerReconciliation.serviceWalletBalanceError}
            </p>
          )}
        </div>
        <div className="rounded-lg bg-black/20 p-3">
          <p className="text-xs text-gray-400">Pending deposits checked</p>
          <p className="mt-1 text-lg font-bold">
            {providerReconciliation.summary.depositsChecked}
          </p>
          <p className="text-xs text-green-300">
            {providerReconciliation.summary.depositMatches} exact matches
          </p>
        </div>
        <div className="rounded-lg bg-black/20 p-3">
          <p className="text-xs text-gray-400">Pending withdrawals checked</p>
          <p className="mt-1 text-lg font-bold">
            {providerReconciliation.summary.withdrawalsChecked}
          </p>
          <p className="text-xs text-green-300">
            {providerReconciliation.summary.withdrawalMatches} exact matches
          </p>
        </div>
        <div className="rounded-lg bg-black/20 p-3">
          <p className="text-xs text-gray-400">Provider history coverage</p>
          <p className="mt-1 text-sm font-semibold">
            STK {providerReconciliation.paginationComplete.stk ? "Complete" : "Partial"} · B2C {providerReconciliation.paginationComplete.b2c ? "Complete" : "Partial"}
          </p>
        </div>
      </div>

      <p className="mt-4 text-xs text-gray-400">
        The B2C payout float is separate from the service wallet and must be checked in the PalPluss Console.
        This screen does not change balances or submit payouts.
      </p>

      {providerReconciliation.legacyFeeRecords.length > 0 && (
        <div className="mt-5 rounded-lg border border-yellow-700/40 bg-yellow-500/5 p-4">
          <h3 className="font-semibold text-yellow-200">
            Historical withdrawals missing fee details ({providerReconciliation.legacyFeeRecords.length})
          </h3>
          <p className="mt-1 text-xs text-gray-400">
            These older records are not changed automatically. Reconcile them against the original provider history before final accounting sign-off.
          </p>
          <div className="mt-3 space-y-2">
            {providerReconciliation.legacyFeeRecords.map((row) => (
              <div key={row.id} className="rounded-lg bg-black/20 p-3 text-xs">
                <p className="break-all text-gray-300">{row.reference}</p>
                <p className="mt-1 text-gray-400">
                  {row.status} · Ledger {row.ledger_status} · KES {(Number(row.amount_cents) / 100).toLocaleString()}
                </p>
                <p className="text-gray-500">
                  Requested KES {(Number(row.requested_amount_cents) / 100).toLocaleString()} · Fee {row.fee_cents == null ? "not recorded" : `KES ${(Number(row.fee_cents) / 100).toLocaleString()}`} · Net {row.net_amount_cents == null ? "not recorded" : `KES ${(Number(row.net_amount_cents) / 100).toLocaleString()}`}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {[
        { title: "Pending deposits", rows: providerReconciliation.deposits },
        { title: "Pending withdrawals", rows: providerReconciliation.withdrawals }
      ].map((group) => (
        <div key={group.title} className="mt-5">
          <h3 className="mb-2 font-semibold">{group.title}</h3>
          {group.rows.length === 0 ? (
            <p className="text-sm text-gray-500">No pending records.</p>
          ) : (
            <div className="space-y-2">
              {group.rows.map((row) => (
                <div key={row.id} className="rounded-lg border border-gray-800 bg-black/20 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="break-all text-xs text-gray-400">
                      {row.reference || row.id}
                    </span>
                    <span className={
                      row.matchStatus === "EXACT_MATCH"
                        ? "text-xs font-semibold text-green-300"
                        : "text-xs font-semibold text-yellow-300"
                    }>
                      {row.matchStatus}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-400">
                    Local: {row.localStatus} · Ledger: {row.ledgerStatus}
                  </p>
                  {row.grossAmountKES !== undefined && (
                    <p className="mt-1 text-xs text-gray-300">
                      Wallet deduction: KES {row.grossAmountKES.toLocaleString()} ·
                      Fee: {row.feeKES == null ? "legacy / not recorded" : `KES ${row.feeKES.toLocaleString()}`} ·
                      M-Pesa payout: KES {row.providerPayoutKES?.toLocaleString() ?? "unknown"}
                    </p>
                  )}
                  {row.candidates.map((candidate) => (
                    <p key={candidate.transactionId} className="mt-1 break-all text-xs text-gray-300">
                      Provider: {candidate.transactionId} · {candidate.status} · {candidate.amount} {candidate.currency}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  )}
</section>

            <section className="mt-10">
  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
    <h2 className="text-xl font-bold">
      Pending PalPluss Withdrawals
    </h2>
    <span className="rounded-full bg-yellow-500/15 px-3 py-1 text-sm text-yellow-300">
      {withdrawals.length} pending
    </span>
  </div>

  {withdrawalError && (
    <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-red-300">
      {withdrawalError}
    </div>
  )}

  {withdrawals.length === 0 ? (
    <div className="rounded-xl border border-gray-800 bg-[#111827] p-6 text-gray-400">
      No pending PalPluss withdrawals.
    </div>
  ) : (
    <div className="space-y-4">
      {withdrawals.map((withdrawal) => (
        <div
          key={withdrawal.id}
          className="rounded-xl border border-gray-800 bg-[#111827] p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="font-semibold">
                {withdrawal.display_name || "Unnamed user"}
              </p>
              <p className="text-sm text-gray-400">
                {withdrawal.email}
              </p>
              <p className="mt-2 text-sm text-gray-300">
                Phone: {withdrawal.phone || "Not provided"}
              </p>
              <p className="mt-1 text-sm text-gray-400">
                Requested: {new Date(withdrawal.created_at).toLocaleString()}
              </p>
            </div>

            <div className="text-left sm:text-right">
              <p className="text-sm text-gray-400">
                Requested budget: KES {Number(withdrawal.requested_amount ?? withdrawal.amount).toLocaleString()}
              </p>
              <p className="text-2xl font-bold text-cyan-300">
                Debited: KES {Number(withdrawal.amount).toLocaleString()}
              </p>
              <p className="text-sm text-gray-300">
                PalPluss fee: KES {Number(withdrawal.fee_amount ?? 0).toLocaleString()}
              </p>
              <p className="text-sm text-green-300">
                Recipient: KES {Number(withdrawal.net_payout_amount ?? withdrawal.amount).toLocaleString()}
              </p>
              <p className="text-sm text-yellow-300">
                {withdrawal.status}
              </p>
            </div>
          </div>

          {(withdrawal.is_frozen || Number(withdrawal.reversal_due || 0) > 0) && (
            <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-300">
              Wallet requires additional review.
              {withdrawal.is_frozen ? " Frozen." : ""}
              {Number(withdrawal.reversal_due || 0) > 0
                ? ` Reversal due: KES ${Number(withdrawal.reversal_due).toLocaleString()}`
                : ""}
            </p>
          )}

          <button
            type="button"
            onClick={() => rejectWithdrawal(withdrawal.id)}
            disabled={reviewingId === withdrawal.id}
            className="mt-5 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-semibold text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {reviewingId === withdrawal.id
              ? "Processing..."
              : "Reject and release funds"}
          </button>
        </div>
      ))}
    </div>
  )}

  <p className="mt-4 text-xs text-gray-500">
    Review only. Rejection releases reserved funds; this dashboard does not send payouts.
  </p>
</section>

          </>
        )}
      </div>
    </main>
  );
}

function StatCard({
  title,
  value,
}: {
  title: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl border border-gray-800 bg-[#111827] p-6">
      <p className="text-sm text-gray-400">{title}</p>
      <p className="mt-3 text-3xl font-bold text-cyan-300">{value}</p>
    </div>
  );
}
