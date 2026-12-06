
import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";

export async function middleware(request: NextRequest) {
  const token = request.cookies.get("aurevex_session")?.value;
  const secret = process.env.AUREVEX_SESSION_SECRET;

  if (!token || !secret || secret.length < 32) {
    const referralCode = request.nextUrl.searchParams.get("ref");
    if (!token && referralCode && /^[A-Z0-9-]{4,32}$/i.test(referralCode)) {
      const signupUrl = new URL("/register", request.url);
      signupUrl.searchParams.set("ref", referralCode.toUpperCase());
      return NextResponse.redirect(signupUrl);
    }
    return NextResponse.redirect(new URL("/login", request.url));
  }

  try {
    await jwtVerify(
      token,
      new TextEncoder().encode(secret)
    );

    return NextResponse.next();
  } catch {
    const response = NextResponse.redirect(
      new URL("/login", request.url)
    );

    response.cookies.delete("aurevex_session");
    return response;
  }
}

export const config = {
  matcher: [
    "/((?!login|register|api|_next/static|_next/image|favicon.ico).*)",
  ],
};
