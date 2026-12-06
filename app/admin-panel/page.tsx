import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { jwtVerify } from "jose";
import { db } from "@/lib/db";
import AdminDashboardClient from "../admin/AdminDashboardClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminPanelPage() {
  const secret = process.env.AUREVEX_SESSION_SECRET;
  const cookieStore = await cookies();
  const token = cookieStore.get("aurevex_session")?.value;

  if (!secret || secret.length < 32 || !token) {
    redirect("/login");
  }

  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret)
    );

    if (!payload.sub || !Number.isInteger(payload.sessionVersion)) {
      redirect("/login");
    }

    const result = await db.query(
      `SELECT role, session_version
       FROM app_users
       WHERE id = $1
       LIMIT 1`,
      [payload.sub]
    );

    const user = result.rows[0];

    if (
      !user ||
      user.role !== "ADMIN" ||
      Number(user.session_version) !== payload.sessionVersion
    ) {
      redirect("/");
    }
  } catch {
    redirect("/");
  }

  return <AdminDashboardClient />;
}
