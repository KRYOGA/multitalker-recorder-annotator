import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth-helpers";

export default async function NewRecordingPage() {
  await requireAdmin();
  redirect("/admin/themes");
}
