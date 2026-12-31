"use server";

import { cookies } from "next/headers";
import { getSessionUser, PARTICIPANT_VIEW_COOKIE } from "@/lib/auth-helpers";

export async function clearParticipantView() {
  if (process.env.VERCEL_ENV !== "preview") return;
  (await cookies()).set(PARTICIPANT_VIEW_COOKIE, "", {
    path: "/", httpOnly: true, secure: true, sameSite: "lax", maxAge: 0,
  });
}

export async function switchPreviewMode(form: FormData) {
  const user = await getSessionUser();
  if (!user?.previewMode) return;

  const mode = form.get("mode");
  if (mode === "admin") {
    await clearParticipantView();
  } else if (mode === "participant") {
    (await cookies()).set(PARTICIPANT_VIEW_COOKIE, user.id, {
      path: "/", httpOnly: true, secure: true, sameSite: "lax",
    });
  }
}
