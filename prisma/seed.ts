import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  console.log("🧹 Cleaning all demo data, records, and logins...");

  // Clean existing tables in dependency order
  await prisma.notification.deleteMany();
  await prisma.revokedToken.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.feedbackTicket.deleteMany();
  await prisma.tahfizProgress.deleteMany();
  await prisma.studentFeePayment.deleteMany();
  await prisma.academicRecord.deleteMany();
  await prisma.attendance.deleteMany();
  await prisma.student.deleteMany();
  await prisma.class.deleteMany();
  await prisma.user.deleteMany();

  console.log("✅ All demo tables cleared.");

  const salt = await bcrypt.genSalt(10);
  const passwordHash = await bcrypt.hash("Agbello@3477", salt);

  const admin = await prisma.user.create({
    data: {
      fullName: "AbdulGaffar Bello",
      email: "Abdulgaffarbello3477@gmail.com",
      passwordHash,
      role: "COMMITTEE", // Global Super Admin access
      isActive: true,
    },
  });

  await prisma.auditLog.create({
    data: {
      userId: admin.id,
      userName: admin.fullName,
      userRole: admin.role,
      action: "SYSTEM_INITIALIZED",
      entityType: "USER",
      entityId: admin.id,
      details: `Production database initialized. Global Super Admin account created for ${admin.email}.`,
    },
  });

  console.log(`🎉 Global Super Admin created: ${admin.email} (${admin.role})`);
}

main()
  .catch((e) => {
    console.error("❌ Database reset failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
