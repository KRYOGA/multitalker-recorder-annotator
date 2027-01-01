"use server";
import { requireAuth } from "@/lib/auth-helpers";
import { changeReview } from "@/lib/speaker-review";
import { revalidatePath } from "next/cache";

export async function saveReview(id: string, input: unknown) {
  const user = await requireAuth();
  const ok = await changeReview(user.id, id, input);
  if (ok) {
    revalidatePath("/reviews");
    revalidatePath("/");
  }
  return ok;
}
