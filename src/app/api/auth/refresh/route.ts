import { NextResponse } from "next/server";
import { getSession, createToken, setAuthCookie } from "@/lib/auth";
import { db } from "@/lib/db";

export async function POST() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Session expired" }, { status: 401 });
  }

  const user = await db.user.findUnique({
    where: { id: session.id },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      isActive: true,
    },
  });

  if (!user || !user.isActive) {
    return NextResponse.json({ error: "Account inactive" }, { status: 401 });
  }

  const newToken = await createToken({
    id: user.id,
    fullName: user.fullName,
    email: user.email || "",
    role: user.role as any,
    isActive: user.isActive,
  });

  await setAuthCookie(newToken);
  return NextResponse.json({ ok: true });
}
