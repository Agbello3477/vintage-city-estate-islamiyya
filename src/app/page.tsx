import { getSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { HomeLandingClient } from "@/components/auth/HomeLandingClient";

export default async function HomePage() {
  const session = await getSession();

  if (session) {
    if (session.role === "COMMITTEE") redirect("/committee");
    if (session.role === "TEACHER") redirect("/teacher");
    if (session.role === "PARENT") redirect("/parent");
  }

  return <HomeLandingClient />;
}
