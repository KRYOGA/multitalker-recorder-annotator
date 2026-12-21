import { NextRequest, NextResponse } from "next/server";
import {
  LAUNCH_ROLES,
  MIN_SECRET_LENGTH,
  allowedReturn,
  isValidState,
  launchClaims,
  signLaunchToken,
} from "@/lib/annotator";
import { getSessionUser } from "@/lib/auth-helpers";

const noStore = {
  "Cache-Control": "no-store",
  // The token travels in the redirect URL: never leak it as a referrer.
  "Referrer-Policy": "no-referrer",
};

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: noStore });
}

// GET /annotator/launch?return=<annotator>/auth/callback&state=<random>
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const returnUrl = allowedReturn(
    params.get("return"),
    process.env.ANNOTATOR_RETURN_URLS,
  );
  const state = params.get("state");
  if (!returnUrl) return fail("Return address not allowed", 400);
  if (!isValidState(state)) return fail("Invalid state", 400);

  const user = await getSessionUser();
  if (!user) {
    const login = new URL("/login", request.nextUrl.origin);
    login.searchParams.set("next", request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.redirect(login, { headers: noStore });
  }
  if (!LAUNCH_ROLES.includes(user.role))
    return fail("Only annotators and admins can open the annotator", 403);

  const secret = process.env.ANNOTATOR_AUTH_SECRET;
  // Its own secret: never one of the bearer tokens.
  if (
    !secret ||
    secret.length < MIN_SECRET_LENGTH ||
    secret === process.env.RECORDER_API_TOKEN ||
    secret === process.env.ANNOTATOR_API_TOKEN
  )
    return fail("Annotator sign-in is not configured", 503);

  const token = signLaunchToken(launchClaims(user, returnUrl, state), secret);
  const target = new URL(returnUrl);
  target.searchParams.set("token", token);
  target.searchParams.set("state", state);
  return NextResponse.redirect(target, { status: 303, headers: noStore });
}
