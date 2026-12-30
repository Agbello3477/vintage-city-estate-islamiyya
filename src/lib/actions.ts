"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "./db";
import {
  hashPassword,
  verifyPassword,
  createToken,
  setAuthCookie,
  clearAuthCookie,
  getSession,
} from "./auth";
import { recordAuditLog } from "./audit";
import { checkRateLimit, resetRateLimit } from "./rate-limit";
import {
  createNotification,
  createBulkNotifications,
  notifyParentOfStudent,
  notifyCommittee,
  notifyTeacher,
  notifyAllUsers,
  getUserNotifications,
  getUnreadNotificationCount,
} from "./notifications";
import {
  loginSchema,
  registerSchema,
  userCreateSchema,
  classCreateSchema,
  studentEnrollSchema,
  attendanceMarkSchema,
  batchAttendanceSchema,
  academicRecordSchema,
  feePaymentToggleSchema,
  feedbackTicketSchema,
  ticketResponseSchema,
} from "./validations";

// --- AUTH ACTIONS ---

export async function loginAction(prevState: any, formData: FormData) {
  const identifier =
    (formData.get("identifier") || formData.get("email"))?.toString().trim() || "";
  const password = formData.get("password")?.toString() || "";

  // 1. Rate limiting check (5 attempts per 15 min)
  const rateLimit = checkRateLimit(`login:${identifier || "anon"}`);
  if (!rateLimit.allowed) {
    const minutesLeft = Math.ceil(rateLimit.resetInMs / 60000);
    return {
      error: `Too many failed login attempts. Please try again in ${minutesLeft} minutes.`,
    };
  }

  // 2. Validate input
  const validation = loginSchema.safeParse({ identifier, password });
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message || "Invalid credentials" };
  }

  // 3. Check user by email (case-insensitive) or phone number
  const normalizedPhone = identifier.replace(/\s+/g, "");
  const user = await db.user.findFirst({
    where: {
      OR: [
        { email: { equals: identifier, mode: "insensitive" } },
        { phoneNumber: identifier },
        ...(normalizedPhone !== identifier ? [{ phoneNumber: normalizedPhone }] : []),
      ],
    },
  });

  if (!user || !user.isActive) {
    return { error: "Invalid email/phone number or account is inactive." };
  }

  const isValid = await verifyPassword(password, user.passwordHash);
  if (!isValid) {
    return { error: "Invalid email/phone number or password." };
  }

  // Reset rate limit on success
  resetRateLimit(`login:${identifier}`);

  // Create token & cookie
  const token = await createToken({
    id: user.id,
    fullName: user.fullName,
    email: user.email || "",
    role: user.role as any,
    isActive: user.isActive,
  });

  await setAuthCookie(token);

  await recordAuditLog({
    userId: user.id,
    userName: user.fullName,
    userRole: user.role,
    action: "USER_LOGIN",
    entityType: "USER",
    entityId: user.id,
    details: `${user.fullName} logged in successfully as ${user.role}.`,
  });

  // Redirect based on role
  if (user.role === "COMMITTEE") redirect("/committee");
  if (user.role === "TEACHER") redirect("/teacher");
  if (user.role === "PARENT") redirect("/parent");
  redirect("/login");
}

export async function registerAction(prevState: any, formData: FormData) {
  const fullName = formData.get("fullName")?.toString().trim() || "";
  const email = formData.get("email")?.toString().trim() || "";
  const phoneNumber = formData.get("phoneNumber")?.toString().trim() || "";
  const password = formData.get("password")?.toString() || "";

  const rateLimit = checkRateLimit(`register:${email || "anon"}`);
  if (!rateLimit.allowed) {
    const minutesLeft = Math.ceil(rateLimit.resetInMs / 60000);
    return {
      error: `Too many registration attempts. Please try again in ${minutesLeft} minutes.`,
    };
  }

  const validation = registerSchema.safeParse({
    fullName,
    email,
    phoneNumber,
    password,
  });
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message || "Invalid registration details" };
  }

  const existingEmail = await db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
  });
  if (existingEmail) {
    return { error: "An account with this email address already exists." };
  }

  if (phoneNumber) {
    const existingPhone = await db.user.findUnique({
      where: { phoneNumber },
    });
    if (existingPhone) {
      return { error: "An account with this phone number already exists." };
    }
  }

  const passwordHash = await hashPassword(password);
  const newUser = await db.user.create({
    data: {
      fullName,
      email,
      phoneNumber: phoneNumber || null,
      passwordHash,
      role: "PARENT",
      isActive: true,
    },
  });

  await recordAuditLog({
    userId: newUser.id,
    userName: newUser.fullName,
    userRole: newUser.role,
    action: "USER_REGISTRATION",
    entityType: "USER",
    entityId: newUser.id,
    details: `New parent account registered: ${newUser.fullName} (${newUser.email}).`,
  });

  await notifyCommittee({
    title: "New Parent Registered",
    message: `${newUser.fullName} (${newUser.email}) has registered a new parent account.`,
    type: "SYSTEM",
    link: "/committee/users",
  });

  const token = await createToken({
    id: newUser.id,
    fullName: newUser.fullName,
    email: newUser.email || "",
    role: newUser.role as any,
    isActive: newUser.isActive,
  });

  await setAuthCookie(token);
  revalidatePath("/committee/users");
  revalidatePath("/committee/students");
  revalidatePath("/teacher/students");
  redirect("/parent");
}

export async function logoutAction() {
  await clearAuthCookie();
  redirect("/");
}

// --- USER & TEACHER ACTIONS (COMMITTEE) ---

export async function createUserAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized: Super Admin access required." };
  }

  const rawData = {
    fullName: formData.get("fullName")?.toString().trim() || "",
    email: formData.get("email")?.toString().trim() || "",
    phoneNumber: formData.get("phoneNumber")?.toString().trim() || "",
    password: formData.get("password")?.toString() || "",
    role: formData.get("role")?.toString() || "PARENT",
  };

  const validation = userCreateSchema.safeParse(rawData);
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message };
  }

  if (rawData.email) {
    const existing = await db.user.findFirst({
      where: { email: { equals: rawData.email, mode: "insensitive" } },
    });
    if (existing) {
      return { error: "A user with this email address already exists." };
    }
  }

  if (rawData.phoneNumber) {
    const existingPhone = await db.user.findUnique({
      where: { phoneNumber: rawData.phoneNumber },
    });
    if (existingPhone) {
      return { error: "A user with this phone number already exists." };
    }
  }

  const passwordHash = await hashPassword(rawData.password);
  const newUser = await db.user.create({
    data: {
      fullName: rawData.fullName,
      email: rawData.email || null,
      phoneNumber: rawData.phoneNumber || null,
      passwordHash,
      role: rawData.role,
      isActive: true,
      mustChangePassword: true,
    },
  });

  await recordAuditLog({
    action: "USER_CREATION",
    entityType: "USER",
    entityId: newUser.id,
    details: `Created new ${newUser.role} user: ${newUser.fullName} (${newUser.email || newUser.phoneNumber || "No email"})`,
  });

  revalidatePath("/committee/users");
  revalidatePath("/committee/students");
  revalidatePath("/teacher/students");
  return { success: true, user: newUser };
}

export async function toggleUserStatusAction(userId: string, currentStatus: boolean) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized." };
  }

  const updated = await db.user.update({
    where: { id: userId },
    data: { isActive: !currentStatus },
  });

  await recordAuditLog({
    action: "USER_STATUS_CHANGE",
    entityType: "USER",
    entityId: updated.id,
    details: `Toggled user status for ${updated.fullName} to ${updated.isActive ? "ACTIVE" : "DEACTIVATED"}`,
  });

  revalidatePath("/committee/users");
  revalidatePath("/committee/students");
  revalidatePath("/teacher/students");
  return { success: true };
}

export async function changeOwnPasswordAction(formData: FormData) {
  const session = await getSession();
  if (!session) {
    return { error: "Unauthorized: Please sign in first." };
  }

  const newPassword = formData.get("newPassword")?.toString() || "";
  const confirmPassword = formData.get("confirmPassword")?.toString() || "";

  if (newPassword.length < 6) {
    return { error: "New password must be at least 6 characters long." };
  }
  if (newPassword !== confirmPassword) {
    return { error: "Passwords do not match." };
  }

  const passwordHash = await hashPassword(newPassword);
  await db.user.update({
    where: { id: session.id },
    data: {
      passwordHash,
      mustChangePassword: false,
    },
  });

  await recordAuditLog({
    userId: session.id,
    userName: session.fullName,
    userRole: session.role,
    action: "USER_PASSWORD_CHANGED",
    entityType: "USER",
    entityId: session.id,
    details: `${session.fullName} changed their password from the default/temporary password.`,
  });

  revalidatePath("/", "layout");
  return { success: true };
}

export async function adminResetPasswordAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized: Super Admin access required." };
  }

  const userId = formData.get("userId")?.toString() || "";
  const newPassword = formData.get("newPassword")?.toString() || "";

  if (!userId) {
    return { error: "User ID is required." };
  }
  if (newPassword.length < 6) {
    return { error: "Temporary password must be at least 6 characters long." };
  }

  const targetUser = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, fullName: true, role: true },
  });

  if (!targetUser) {
    return { error: "User account not found." };
  }

  const passwordHash = await hashPassword(newPassword);
  await db.user.update({
    where: { id: userId },
    data: {
      passwordHash,
      mustChangePassword: true,
    },
  });

  await recordAuditLog({
    action: "ADMIN_PASSWORD_RESET",
    entityType: "USER",
    entityId: userId,
    details: `${session.fullName} reset the password for ${targetUser.fullName} (${targetUser.role}). User will be required to change password at next login.`,
  });

  await createNotification({
    userId,
    title: "🔐 Password Reset by Admin",
    message: `Your account password was reset by ${session.fullName}. Please change it upon your next login.`,
    type: "SYSTEM",
  });

  revalidatePath("/committee/users");
  return { success: true };
}

// --- CLASS ACTIONS ---

export async function createClassAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized." };
  }

  const rawData = {
    name: formData.get("name")?.toString() || "",
    academicYear: formData.get("academicYear")?.toString() || "2025/2026",
    teacherId: formData.get("teacherId")?.toString() || null,
  };

  const validation = classCreateSchema.safeParse(rawData);
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message };
  }

  const newClass = await db.class.create({
    data: {
      name: rawData.name,
      academicYear: rawData.academicYear,
      teacherId: rawData.teacherId || null,
    },
  });

  await recordAuditLog({
    action: "CLASS_CREATION",
    entityType: "CLASS",
    entityId: newClass.id,
    details: `Created class: ${newClass.name} (${newClass.academicYear})`,
  });

  revalidatePath("/committee/classes");
  return { success: true };
}

export async function updateClassAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized: Super Admin access required." };
  }

  const classId = formData.get("classId")?.toString() || "";
  const name = formData.get("name")?.toString() || "";
  const academicYear = formData.get("academicYear")?.toString() || "2025/2026";
  const teacherId = formData.get("teacherId")?.toString() || null;

  if (!classId || !name) {
    return { error: "Class ID and name are required." };
  }

  const updatedClass = await db.class.update({
    where: { id: classId },
    data: {
      name,
      academicYear,
      teacherId: teacherId || null,
    },
    include: {
      teacher: true,
    },
  });

  await recordAuditLog({
    action: "CLASS_TEACHER_ASSIGNMENT",
    entityType: "CLASS",
    entityId: updatedClass.id,
    details: `Committee ${session.fullName} assigned ${updatedClass.teacher?.fullName || "Unassigned"} to class ${updatedClass.name} (${updatedClass.academicYear})`,
  });

  revalidatePath("/committee/classes");
  revalidatePath("/teacher");
  revalidatePath("/teacher/students");
  revalidatePath("/teacher/attendance");
  revalidatePath("/teacher/gradebook");
  return { success: true, updatedClass };
}

// --- TEACHER CLASS OWNERSHIP HELPERS ---

async function isAuthorizedForClass(userId: string, role: string, classId: string): Promise<boolean> {
  if (role === "COMMITTEE") return true;
  if (role !== "TEACHER") return false;
  const cls = await db.class.findUnique({
    where: { id: classId },
    select: { teacherId: true },
  });
  return cls?.teacherId === userId;
}

async function isAuthorizedForStudent(userId: string, role: string, studentId: string): Promise<boolean> {
  if (role === "COMMITTEE") return true;
  if (role !== "TEACHER") return false;
  const student = await db.student.findUnique({
    where: { id: studentId },
    select: { class: { select: { teacherId: true } } },
  });
  return student?.class?.teacherId === userId;
}

// --- STUDENT ENROLLMENT ACTIONS ---

export async function enrollStudentAction(formData: FormData) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized: Only Committee or Teachers can enroll students." };
  }

  const hasMed = formData.get("hasMedicalCondition") === "true" || formData.get("hasMedicalCondition") === "on";

  const rawData = {
    admissionNumber: formData.get("admissionNumber")?.toString() || "",
    fullName: formData.get("fullName")?.toString() || "",
    gender: formData.get("gender")?.toString() || "MALE",
    dateOfBirth: formData.get("dateOfBirth")?.toString() || null,
    address: formData.get("address")?.toString() || null,
    phoneNumber: formData.get("phoneNumber")?.toString() || null,
    hasMedicalCondition: hasMed,
    medicalConditionDetails: formData.get("medicalConditionDetails")?.toString() || null,
    commencementDate: formData.get("commencementDate")?.toString() || null,
    classId: formData.get("classId")?.toString() || "",
    parentId: formData.get("parentId")?.toString() || "",
  };

  const validation = studentEnrollSchema.safeParse(rawData);
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message };
  }

  if (!(await isAuthorizedForClass(session.id, session.role, rawData.classId))) {
    return { error: "Unauthorized: You can only enroll students into your assigned classes." };
  }

  const existing = await db.student.findUnique({
    where: { admissionNumber: rawData.admissionNumber },
  });
  if (existing) {
    return { error: "A student with this admission number already exists." };
  }

  const student = await db.student.create({
    data: {
      admissionNumber: rawData.admissionNumber,
      fullName: rawData.fullName,
      gender: rawData.gender,
      dateOfBirth: rawData.dateOfBirth ? new Date(rawData.dateOfBirth) : null,
      address: rawData.address,
      phoneNumber: rawData.phoneNumber,
      hasMedicalCondition: rawData.hasMedicalCondition,
      medicalConditionDetails: rawData.hasMedicalCondition ? rawData.medicalConditionDetails : null,
      commencementDate: rawData.commencementDate ? new Date(rawData.commencementDate) : null,
      classId: rawData.classId,
      parentId: rawData.parentId,
    },
    include: {
      class: true,
    },
  });

  // Initialize 3-Term Fee Ledger for student
  const academicYear = student.class.academicYear || "2025/2026";
  for (let term = 1; term <= 3; term++) {
    await db.studentFeePayment.create({
      data: {
        studentId: student.id,
        academicYear,
        termIndex: term,
        totalDue: 15000,
        isPaid: false,
        amountPaid: 0,
      },
    });
  }

  await recordAuditLog({
    action: "STUDENT_ENROLLMENT",
    entityType: "STUDENT",
    entityId: student.id,
    details: `Enrolled student ${student.fullName} (${student.admissionNumber}) into class ${student.class.name}`,
  });

  // 🔔 In-App Notification: Notify Parent & Committee
  await notifyParentOfStudent(student.id, {
    title: "🎉 Enrollment Confirmed",
    message: `Assalamu Alaikum! Your child ${student.fullName} (Adm: ${student.admissionNumber}) has been successfully enrolled in ${student.class.name}.`,
    type: "ENROLLMENT",
    link: "/parent",
  });

  await notifyCommittee({
    title: "New Student Enrolled",
    message: `${student.fullName} was enrolled into ${student.class.name} by ${session.fullName}.`,
    type: "ENROLLMENT",
    link: "/committee/students",
  });

  revalidatePath("/committee/students");
  revalidatePath("/committee/users");
  revalidatePath("/teacher/students");
  revalidatePath("/notifications");
  return { success: true, student };
}

export async function assignChildrenToParentAction(parentId: string, studentIds: string[]) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized: Only Committee or Teachers can assign children." };
  }

  const parent = await db.user.findUnique({
    where: { id: parentId },
    include: { children: true },
  });

  if (!parent || parent.role !== "PARENT") {
    return { error: "Target parent user not found or invalid role." };
  }

  // Link selected students to this parent
  if (studentIds.length > 0) {
    await db.student.updateMany({
      where: { id: { in: studentIds } },
      data: { parentId },
    });
  }

  await recordAuditLog({
    action: "PARENT_CHILDREN_ASSIGNMENT",
    entityType: "USER",
    entityId: parent.id,
    details: `${session.fullName} assigned ${studentIds.length} children to parent ${parent.fullName} (${parent.email})`,
  });

  revalidatePath("/committee/users");
  revalidatePath("/committee/students");
  revalidatePath("/teacher/students");
  revalidatePath("/parent");
  return { success: true };
}

export async function updateStudentAction(formData: FormData) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized." };
  }

  const studentId = formData.get("studentId")?.toString() || "";
  const fullName = formData.get("fullName")?.toString() || "";
  const gender = formData.get("gender")?.toString() || "MALE";
  const dateOfBirth = formData.get("dateOfBirth")?.toString() || null;
  const address = formData.get("address")?.toString() || null;
  const phoneNumber = formData.get("phoneNumber")?.toString() || null;
  const hasMed = formData.get("hasMedicalCondition") === "true" || formData.get("hasMedicalCondition") === "on";
  const medicalConditionDetails = formData.get("medicalConditionDetails")?.toString() || null;
  const commencementDate = formData.get("commencementDate")?.toString() || null;
  const classId = formData.get("classId")?.toString() || "";
  const parentId = formData.get("parentId")?.toString() || "";

  if (!studentId || !fullName || !classId || !parentId) {
    return { error: "Required fields missing." };
  }

  if (
    !(await isAuthorizedForStudent(session.id, session.role, studentId)) ||
    !(await isAuthorizedForClass(session.id, session.role, classId))
  ) {
    return { error: "Unauthorized: You can only manage students in your assigned classes." };
  }

  const updated = await db.student.update({
    where: { id: studentId },
    data: {
      fullName,
      gender,
      dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
      address,
      phoneNumber,
      hasMedicalCondition: hasMed,
      medicalConditionDetails: hasMed ? medicalConditionDetails : null,
      commencementDate: commencementDate ? new Date(commencementDate) : null,
      classId,
      parentId,
    },
    include: {
      class: true,
      parent: true,
    },
  });

  await recordAuditLog({
    action: "STUDENT_UPDATED",
    entityType: "STUDENT",
    entityId: updated.id,
    details: `Updated profile for student ${updated.fullName} (Class: ${updated.class.name}, Parent: ${updated.parent.fullName})`,
  });

  revalidatePath("/committee/students");
  revalidatePath("/committee/users");
  revalidatePath("/teacher/students");
  return { success: true, student: updated };
}

// --- ATTENDANCE ACTIONS (SCHEDULE ENFORCEMENT & BATCH ACTIONS) ---

export async function markSingleAttendanceAction(data: {
  studentId: string;
  classId: string;
  sessionDate: string;
  status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
  action: "CHECK_IN" | "CHECK_OUT" | "STATUS_ONLY";
  remarks?: string;
}) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized." };
  }

  if (!(await isAuthorizedForClass(session.id, session.role, data.classId))) {
    return { error: "Unauthorized: You can only mark attendance for your assigned classes." };
  }

  const now = new Date();
  const existing = await db.attendance.findUnique({
    where: {
      student_session_unique: {
        studentId: data.studentId,
        sessionDate: data.sessionDate,
      },
    },
  });

  let checkInTime = existing?.checkInTime;
  let checkOutTime = existing?.checkOutTime;

  if (data.action === "CHECK_IN") {
    checkInTime = now;
  } else if (data.action === "CHECK_OUT") {
    checkOutTime = now;
  }

  const record = await db.attendance.upsert({
    where: {
      student_session_unique: {
        studentId: data.studentId,
        sessionDate: data.sessionDate,
      },
    },
    create: {
      studentId: data.studentId,
      classId: data.classId,
      sessionDate: data.sessionDate,
      status: data.status,
      checkInTime: data.action === "CHECK_IN" ? now : null,
      checkOutTime: data.action === "CHECK_OUT" ? now : null,
      markedById: session.id,
      remarks: data.remarks || null,
    },
    update: {
      status: data.status,
      checkInTime,
      checkOutTime,
      markedById: session.id,
      remarks: data.remarks !== undefined ? data.remarks : existing?.remarks,
    },
  });

  await recordAuditLog({
    action: "ATTENDANCE_MARKED",
    entityType: "ATTENDANCE",
    entityId: record.id,
    details: `${session.fullName} marked ${data.status} for student (Date: ${data.sessionDate}, Action: ${data.action})`,
  });

  // 🔔 In-App Notification: Notify Parent
  const student = await db.student.findUnique({
    where: { id: data.studentId },
    select: { fullName: true },
  });
  await notifyParentOfStudent(data.studentId, {
    title: `📅 Attendance: ${data.status}`,
    message: `${student?.fullName || "Your child"} was marked ${data.status} for session on ${data.sessionDate}${
      data.action === "CHECK_IN" ? " (Checked In)" : data.action === "CHECK_OUT" ? " (Checked Out)" : ""
    }.`,
    type: "ATTENDANCE",
    link: "/parent/attendance",
  });

  revalidatePath("/teacher/attendance");
  revalidatePath("/committee/attendance");
  revalidatePath("/parent/attendance");
  revalidatePath("/notifications");
  return { success: true, record };
}

export async function batchAttendanceAction(params: {
  classId: string;
  sessionDate: string;
  actionType: "BATCH_CHECK_IN" | "BATCH_CHECK_OUT" | "SAVE_ALL";
  studentsData: Array<{
    studentId: string;
    status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
    remarks?: string;
  }>;
}) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized." };
  }

  const now = new Date();

  for (const item of params.studentsData) {
    const existing = await db.attendance.findUnique({
      where: {
        student_session_unique: {
          studentId: item.studentId,
          sessionDate: params.sessionDate,
        },
      },
    });

    let checkIn = existing?.checkInTime;
    let checkOut = existing?.checkOutTime;

    if (params.actionType === "BATCH_CHECK_IN") {
      checkIn = now;
    } else if (params.actionType === "BATCH_CHECK_OUT") {
      checkOut = now;
    }

    await db.attendance.upsert({
      where: {
        student_session_unique: {
          studentId: item.studentId,
          sessionDate: params.sessionDate,
        },
      },
      create: {
        studentId: item.studentId,
        classId: params.classId,
        sessionDate: params.sessionDate,
        status: item.status,
        checkInTime: params.actionType === "BATCH_CHECK_IN" ? now : null,
        checkOutTime: params.actionType === "BATCH_CHECK_OUT" ? now : null,
        markedById: session.id,
        remarks: item.remarks || null,
      },
      update: {
        status: item.status,
        checkInTime: checkIn,
        checkOutTime: checkOut,
        markedById: session.id,
        remarks: item.remarks || existing?.remarks || null,
      },
    });

    // 🔔 Notify Parent
    const s = await db.student.findUnique({ where: { id: item.studentId }, select: { fullName: true } });
    await notifyParentOfStudent(item.studentId, {
      title: `📅 Attendance: ${item.status}`,
      message: `${s?.fullName || "Your child"} was marked ${item.status} for Islamiyya session on ${params.sessionDate}.`,
      type: "ATTENDANCE",
      link: "/parent/attendance",
    });
  }

  await recordAuditLog({
    action: "BATCH_ATTENDANCE_EXECUTED",
    entityType: "ATTENDANCE",
    details: `${session.fullName} executed ${params.actionType} for ${params.studentsData.length} students on ${params.sessionDate}`,
  });

  revalidatePath("/teacher/attendance");
  revalidatePath("/committee/attendance");
  revalidatePath("/parent/attendance");
  revalidatePath("/notifications");
  return { success: true };
}

export async function batchSaveAttendanceAction(params: {
  classId: string;
  sessionDate: string;
  records: Array<{
    studentId: string;
    status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED";
    checkInTime?: string | null;
    checkOutTime?: string | null;
    remarks?: string;
  }>;
}) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized." };
  }

  if (!(await isAuthorizedForClass(session.id, session.role, params.classId))) {
    return { error: "Unauthorized: You can only save attendance for your assigned classes." };
  }

  for (const item of params.records) {
    const checkIn = item.checkInTime ? new Date(item.checkInTime) : null;
    const checkOut = item.checkOutTime ? new Date(item.checkOutTime) : null;

    await db.attendance.upsert({
      where: {
        student_session_unique: {
          studentId: item.studentId,
          sessionDate: params.sessionDate,
        },
      },
      create: {
        studentId: item.studentId,
        classId: params.classId,
        sessionDate: params.sessionDate,
        status: item.status,
        checkInTime: checkIn,
        checkOutTime: checkOut,
        markedById: session.id,
        remarks: item.remarks || null,
      },
      update: {
        status: item.status,
        checkInTime: checkIn,
        checkOutTime: checkOut,
        markedById: session.id,
        remarks: item.remarks !== undefined ? item.remarks : null,
      },
    });

    // 🔔 Notify Parent
    const s = await db.student.findUnique({ where: { id: item.studentId }, select: { fullName: true } });
    await notifyParentOfStudent(item.studentId, {
      title: `📅 Attendance: ${item.status}`,
      message: `${s?.fullName || "Your child"} was marked ${item.status} for Islamiyya session on ${params.sessionDate}.`,
      type: "ATTENDANCE",
      link: "/parent/attendance",
    });
  }

  await recordAuditLog({
    action: "BATCH_ATTENDANCE_SAVED",
    entityType: "ATTENDANCE",
    entityId: params.classId,
    details: `${session.fullName} saved batch attendance for ${params.records.length} students on ${params.sessionDate}`,
  });

  revalidatePath("/teacher/attendance");
  revalidatePath("/committee/attendance");
  revalidatePath("/parent/attendance");
  return { success: true };
}

// --- ACADEMIC & TAHFIZ GRADES ACTIONS ---

export async function createAcademicRecordAction(formData: FormData) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized: Only Teachers and Committee can record grades." };
  }

  const rawData = {
    studentId: formData.get("studentId")?.toString() || "",
    classId: formData.get("classId")?.toString() || "",
    subject: formData.get("subject")?.toString() || "",
    title: formData.get("title")?.toString() || "",
    type: formData.get("type")?.toString() as any,
    score: Number(formData.get("score")),
    totalObtainable: Number(formData.get("totalObtainable") || 100),
    assessmentDate: formData.get("assessmentDate")?.toString() || new Date().toISOString().split("T")[0],
    teacherFeedback: formData.get("teacherFeedback")?.toString() || "",
  };

  const validation = academicRecordSchema.safeParse(rawData);
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message };
  }

  if (!(await isAuthorizedForClass(session.id, session.role, rawData.classId))) {
    return { error: "Unauthorized: You can only record grades for your assigned classes." };
  }

  const record = await db.academicRecord.create({
    data: {
      studentId: rawData.studentId,
      classId: rawData.classId,
      subject: rawData.subject,
      title: rawData.title,
      type: rawData.type,
      score: rawData.score,
      totalObtainable: rawData.totalObtainable,
      assessmentDate: new Date(rawData.assessmentDate),
      teacherFeedback: rawData.teacherFeedback || null,
      gradedById: session.id,
    },
    include: {
      student: true,
    },
  });

  await recordAuditLog({
    action: "GRADE_MUTATION",
    entityType: "ACADEMIC_RECORD",
    entityId: record.id,
    details: `${session.fullName} entered score ${record.score}/${record.totalObtainable} for ${record.student.fullName} in [${record.subject}: ${record.title}]`,
  });

  // 🔔 In-App Notification: Notify Parent of new assessment grade
  await notifyParentOfStudent(record.studentId, {
    title: `📝 Assessment Grade: ${record.subject}`,
    message: `${record.student.fullName} scored ${record.score}/${record.totalObtainable} in ${record.subject} ("${record.title}").`,
    type: "ACADEMIC",
    link: "/parent/academics",
  });

  revalidatePath("/teacher/gradebook");
  revalidatePath("/committee/academics");
  revalidatePath("/parent/academics");
  revalidatePath("/notifications");
  return { success: true, record };
}

// --- TERMLY FEE LEDGER, INSTALLMENT & RECEIPT ACTIONS ---

export interface TermAllocationItem {
  termIndex: number;
  termLabel: string;
  appliedAmount: number;
  termTotalDue: number;
  termPaidAfter: number;
  balanceAfter: number;
  status: "PAID" | "PARTIAL" | "DUE";
}

export async function recordTermFeePaymentAction(data: {
  studentId: string;
  academicYear?: string;
  startingTerm: number;
  amountPaid: number;
  termFeeAmount?: number;
  paymentMethod?: "CASH" | "TRANSFER" | "POS" | "OTHER";
  notes?: string;
}) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized: Only Committee and Teachers can record fee payments." };
  }

  if (!data.studentId) {
    return { error: "Student ID is required." };
  }

  const student = await db.student.findUnique({
    where: { id: data.studentId },
    include: {
      class: true,
      parent: true,
    },
  });

  if (!student) {
    return { error: "Student record not found." };
  }

  if (session.role === "TEACHER" && student.class?.teacherId !== session.id) {
    return { error: "Unauthorized: You can only record fees for students in your assigned classes." };
  }

  const academicYear =
    data.academicYear && data.academicYear.trim().length >= 4
      ? data.academicYear.trim()
      : student.class?.academicYear || "2025/2026";

  const startingTerm = Number(data.startingTerm);
  const amountPaid = Number(data.amountPaid);
  const termFeeAmount =
    Number.isFinite(Number(data.termFeeAmount)) && Number(data.termFeeAmount) > 0
      ? Number(data.termFeeAmount)
      : 15000;
  const paymentMethod = data.paymentMethod || "CASH";

  const validation = feePaymentToggleSchema.safeParse({
    studentId: data.studentId,
    academicYear,
    termIndex: startingTerm,
    amountPaid,
    termFeeAmount,
    paymentMethod,
    notes: data.notes || null,
  });

  if (!validation.success) {
    return { error: validation.error.errors[0]?.message || "Validation failed" };
  }

  try {
    const existingTerms = await db.studentFeePayment.findMany({
      where: {
        studentId: data.studentId,
        academicYear,
      },
      orderBy: { termIndex: "asc" },
    });

    const termMap = new Map(existingTerms.map((t) => [t.termIndex, t]));
    const termLabels: Record<number, string> = {
      1: "1st Term",
      2: "2nd Term",
      3: "3rd Term",
    };

    let remaining = amountPaid;
    const allocations: TermAllocationItem[] = [];
    const now = new Date();

    // Allocate across startingTerm -> 3rd Term (supports installments & multi-term overhead)
    for (let t = startingTerm; t <= 3; t++) {
      if (remaining <= 0) break;

      const existing = termMap.get(t);
      const totalDue = existing?.totalDue && existing.totalDue > 0 ? existing.totalDue : termFeeAmount;
      const alreadyPaid = existing?.amountPaid || 0;
      const balance = Math.max(0, totalDue - alreadyPaid);

      if (balance <= 0) continue;

      const applied = Math.min(balance, remaining);
      const newPaid = alreadyPaid + applied;
      const isPaid = newPaid >= totalDue;
      const newBalance = Math.max(0, totalDue - newPaid);

      await db.studentFeePayment.upsert({
        where: {
          unique_student_term_fee: {
            studentId: data.studentId,
            academicYear,
            termIndex: t,
          },
        },
        create: {
          studentId: data.studentId,
          academicYear,
          termIndex: t,
          totalDue,
          isPaid,
          amountPaid: newPaid,
          paidAt: now,
          recordedById: session.id,
        },
        update: {
          totalDue,
          isPaid,
          amountPaid: newPaid,
          paidAt: now,
          recordedById: session.id,
        },
      });

      remaining -= applied;

      allocations.push({
        termIndex: t,
        termLabel: termLabels[t] || `Term ${t}`,
        appliedAmount: applied,
        termTotalDue: totalDue,
        termPaidAfter: newPaid,
        balanceAfter: newBalance,
        status: isPaid ? "PAID" : "PARTIAL",
      });
    }

    // Any surplus beyond all remaining terms becomes student overhead credit
    const overheadCredit = remaining > 0 ? remaining : 0;
    if (overheadCredit > 0) {
      await db.student.update({
        where: { id: data.studentId },
        data: {
          feeCredit: { increment: overheadCredit },
        },
      });
    }

    const txCount = await db.feeTransaction.count();
    const yearShort = new Date().getFullYear();
    const randomSuffix = Math.random().toString(36).substring(2, 5).toUpperCase();
    const receiptNumber = `MIWT-REC-${yearShort}-${String(txCount + 1).padStart(4, "0")}-${randomSuffix}`;

    const transaction = await db.feeTransaction.create({
      data: {
        receiptNumber,
        studentId: data.studentId,
        academicYear,
        startingTerm,
        amountPaid,
        termFeeAmount,
        paymentMethod,
        allocationJson: JSON.stringify(allocations),
        overheadCredit,
        notes: data.notes?.trim() || null,
        recordedById: session.id,
        recordedByName: session.fullName,
      },
    });

    const summaryText = allocations
      .map((a) => `${a.termLabel}: ₦${a.appliedAmount.toLocaleString()} (${a.status})`)
      .join(", ");

    await recordAuditLog({
      action: "FEE_PAYMENT_RECORDED",
      entityType: "FEE_TRANSACTION",
      entityId: transaction.id,
      details: `${session.fullName} recorded ₦${amountPaid.toLocaleString()} (${paymentMethod}) for ${student.fullName}. Receipt: ${receiptNumber}. Allocation: ${summaryText}${
        overheadCredit > 0 ? ` | Overhead Credit: ₦${overheadCredit.toLocaleString()}` : ""
      }`,
    });

    await notifyParentOfStudent(data.studentId, {
      title: `🧾 Fee Receipt Issued (${receiptNumber})`,
      message: `Payment of ₦${amountPaid.toLocaleString()} received for ${student.fullName} (${summaryText}${
        overheadCredit > 0 ? `, +₦${overheadCredit.toLocaleString()} Overhead Credit` : ""
      }). View or download your official receipt in Fee Status.`,
      type: "FEE",
      link: "/parent/fees",
    });

    revalidatePath("/teacher/fees");
    revalidatePath("/committee/fees");
    revalidatePath("/parent/fees");
    revalidatePath("/parent");
    revalidatePath("/notifications");

    // Compute updated total outstanding balance for the year
    const updatedTerms = await db.studentFeePayment.findMany({
      where: { studentId: data.studentId, academicYear },
    });
    const updatedTermMap = new Map(updatedTerms.map((t) => [t.termIndex, t]));
    let totalYearBalance = 0;
    for (let t = 1; t <= 3; t++) {
      const row = updatedTermMap.get(t);
      const due = row?.totalDue && row.totalDue > 0 ? row.totalDue : termFeeAmount;
      const paid = row?.amountPaid || 0;
      totalYearBalance += Math.max(0, due - paid);
    }

    return {
      success: true,
      receipt: {
        id: transaction.id,
        receiptNumber: transaction.receiptNumber,
        studentName: student.fullName,
        admissionNumber: student.admissionNumber,
        className: student.class?.name || "Unassigned",
        parentName: student.parent?.fullName || "Parent / Guardian",
        parentPhone: student.parent?.phoneNumber || null,
        academicYear,
        amountPaid,
        paymentMethod,
        allocations,
        overheadCredit,
        totalYearBalance,
        notes: transaction.notes,
        recordedByName: session.fullName,
        createdAt: transaction.createdAt.toISOString(),
      },
    };
  } catch (err: any) {
    console.error("Error recording termly fee payment:", err);
    return { error: err?.message || "Failed to record fee payment in database." };
  }
}

export async function resetTermFeeAction(data: {
  studentId: string;
  academicYear: string;
  termIndex: number;
}) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized: Only Super Admin (Committee) can reset term fee status." };
  }

  await db.studentFeePayment.upsert({
    where: {
      unique_student_term_fee: {
        studentId: data.studentId,
        academicYear: data.academicYear,
        termIndex: data.termIndex,
      },
    },
    create: {
      studentId: data.studentId,
      academicYear: data.academicYear,
      termIndex: data.termIndex,
      totalDue: 15000,
      isPaid: false,
      amountPaid: 0,
      paidAt: null,
      recordedById: session.id,
    },
    update: {
      isPaid: false,
      amountPaid: 0,
      paidAt: null,
      recordedById: session.id,
    },
  });

  await recordAuditLog({
    action: "FEE_STATUS_RESET",
    entityType: "FEE_PAYMENT",
    entityId: data.studentId,
    details: `${session.fullName} reset Term ${data.termIndex} (${data.academicYear}) fee status to DUE.`,
  });

  revalidatePath("/teacher/fees");
  revalidatePath("/committee/fees");
  revalidatePath("/parent/fees");
  revalidatePath("/parent");
  return { success: true };
}

// --- FEEDBACK & COMPLAINTS ACTIONS ---

export async function submitFeedbackTicketAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "PARENT") {
    return { error: "Unauthorized: Only parents can submit feedback tickets." };
  }

  const rawData = {
    studentId: formData.get("studentId")?.toString() || null,
    category: formData.get("category")?.toString() as any,
    title: formData.get("title")?.toString() || "",
    message: formData.get("message")?.toString() || "",
  };

  const validation = feedbackTicketSchema.safeParse(rawData);
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message };
  }

  const ticket = await db.feedbackTicket.create({
    data: {
      parentId: session.id,
      studentId: rawData.studentId || null,
      category: rawData.category,
      title: rawData.title,
      message: rawData.message,
      status: "OPEN",
    },
  });

  await recordAuditLog({
    action: "TICKET_SUBMISSION",
    entityType: "FEEDBACK_TICKET",
    entityId: ticket.id,
    details: `Parent ${session.fullName} submitted ticket [${ticket.category}]: ${ticket.title}`,
  });

  // 🔔 In-App Notification: Notify Committee of new ticket
  await notifyCommittee({
    title: `📩 New Ticket [${ticket.category}]`,
    message: `${session.fullName} submitted an inquiry: "${ticket.title}".`,
    type: "TICKET",
    link: "/committee/tickets",
  });

  revalidatePath("/parent/tickets");
  revalidatePath("/committee/tickets");
  revalidatePath("/notifications");
  return { success: true, ticket };
}

export async function respondTicketAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized: Only Committee members can respond to tickets." };
  }

  const rawData = {
    ticketId: formData.get("ticketId")?.toString() || "",
    status: formData.get("status")?.toString() as any,
    committeeResponse: formData.get("committeeResponse")?.toString() || "",
  };

  const validation = ticketResponseSchema.safeParse(rawData);
  if (!validation.success) {
    return { error: validation.error.errors[0]?.message };
  }

  const ticket = await db.feedbackTicket.update({
    where: { id: rawData.ticketId },
    data: {
      status: rawData.status,
      committeeResponse: rawData.committeeResponse,
      respondedById: session.id,
      respondedAt: new Date(),
    },
    include: {
      parent: true,
    },
  });

  await recordAuditLog({
    action: "TICKET_RESOLUTION",
    entityType: "FEEDBACK_TICKET",
    entityId: ticket.id,
    details: `Committee ${session.fullName} updated ticket status to ${ticket.status} with official response`,
  });

  // 🔔 In-App Notification: Notify Parent of committee reply
  await createNotification({
    userId: ticket.parentId,
    title: `💬 Committee Response: ${ticket.title}`,
    message: `The Islamiyya Committee responded to your ticket: "${ticket.title}". Status: ${ticket.status}.`,
    type: "TICKET",
    link: "/parent/tickets",
  });

  revalidatePath("/committee/tickets");
  revalidatePath("/parent/tickets");
  revalidatePath("/notifications");
  return { success: true, ticket };
}

// --- TAHFIZ (QURAN MEMORIZATION) ACTIONS ---

export async function saveTahfizProgressAction(data: {
  studentId: string;
  juzNumber: number;
  surahNumber: number;
  surahName: string;
  surahNameAr?: string;
  startAyah: number;
  endAyah: number;
  totalAyahs: number;
  status: "COMPLETED" | "IN_PROGRESS" | "REVISION_NEEDED";
  quality: "MUMTAZ" | "JAYYID_JIDDAN" | "JAYYID" | "MAQBOOL";
  voiceNote?: string | null;
  audioDuration?: number | null;
  teacherNote?: string | null;
}) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized: Only Ustadhs and Committee can assess Tahfiz progress." };
  }

  if (!(await isAuthorizedForStudent(session.id, session.role, data.studentId))) {
    return { error: "Unauthorized: You can only evaluate Tahfiz for students in your assigned classes." };
  }

  const existing = await db.tahfizProgress.findFirst({
    where: {
      studentId: data.studentId,
      surahNumber: data.surahNumber,
    },
  });

  let record;
  if (existing) {
    record = await db.tahfizProgress.update({
      where: { id: existing.id },
      data: {
        juzNumber: data.juzNumber,
        surahName: data.surahName,
        surahNameAr: data.surahNameAr || existing.surahNameAr,
        startAyah: data.startAyah,
        endAyah: data.endAyah,
        totalAyahs: data.totalAyahs,
        status: data.status,
        quality: data.quality,
        voiceNote: data.voiceNote !== undefined ? data.voiceNote : existing.voiceNote,
        audioDuration: data.audioDuration !== undefined ? data.audioDuration : existing.audioDuration,
        teacherNote: data.teacherNote !== undefined ? data.teacherNote : existing.teacherNote,
        evaluatedById: session.id,
        evaluatedAt: new Date(),
      },
    });
  } else {
    record = await db.tahfizProgress.create({
      data: {
        studentId: data.studentId,
        juzNumber: data.juzNumber,
        surahNumber: data.surahNumber,
        surahName: data.surahName,
        surahNameAr: data.surahNameAr || null,
        startAyah: data.startAyah,
        endAyah: data.endAyah,
        totalAyahs: data.totalAyahs,
        status: data.status,
        quality: data.quality,
        voiceNote: data.voiceNote || null,
        audioDuration: data.audioDuration || null,
        teacherNote: data.teacherNote || null,
        evaluatedById: session.id,
        evaluatedAt: new Date(),
      },
    });
  }

  const student = await db.student.findUnique({
    where: { id: data.studentId },
    select: { fullName: true },
  });

  await recordAuditLog({
    action: "TAHFIZ_EVALUATION_SAVED",
    entityType: "TAHFIZ_PROGRESS",
    entityId: record.id,
    details: `${session.fullName} evaluated Tahfiz for ${student?.fullName || "student"} on Surah ${data.surahName} (Status: ${data.status}, Quality: ${data.quality})`,
  });

  // 🔔 In-App Notification: Notify Parent with voice note indicator
  await notifyParentOfStudent(data.studentId, {
    title: `📖 Quran Tahfiz: Surah ${data.surahName}`,
    message: `${student?.fullName || "Your child"} was evaluated on Surah ${data.surahName} (${data.quality})${
      data.voiceNote ? " with an audio voice note from the Ustadh" : ""
    }.`,
    type: "TAHFIZ",
    link: "/parent/academics",
  });

  revalidatePath("/parent/academics");
  revalidatePath("/teacher/gradebook");
  revalidatePath("/committee/academics");
  revalidatePath("/notifications");
  return { success: true, record };
}

export async function deleteTahfizProgressAction(id: string) {
  const session = await getSession();
  if (!session || (session.role !== "COMMITTEE" && session.role !== "TEACHER")) {
    return { error: "Unauthorized." };
  }

  if (session.role === "TEACHER") {
    const existing = await db.tahfizProgress.findUnique({
      where: { id },
      select: { studentId: true },
    });
    if (!existing || !(await isAuthorizedForStudent(session.id, session.role, existing.studentId))) {
      return { error: "Unauthorized: You can only modify Tahfiz records for your assigned classes." };
    }
  }

  await db.tahfizProgress.delete({
    where: { id },
  });

  await recordAuditLog({
    action: "TAHFIZ_EVALUATION_DELETED",
    entityType: "TAHFIZ_PROGRESS",
    entityId: id,
    details: `${session.fullName} removed Tahfiz record ${id}`,
  });

  revalidatePath("/parent/academics");
  revalidatePath("/teacher/gradebook");
  revalidatePath("/committee/academics");
  revalidatePath("/notifications");
  return { success: true };
}

// --- NOTIFICATION MANAGEMENT ACTIONS ---

export async function fetchNotificationsAction(options?: {
  onlyUnread?: boolean;
  limit?: number;
  type?: string;
}) {
  const session = await getSession();
  if (!session) return { notifications: [], unreadCount: 0 };

  const [notifications, unreadCount] = await Promise.all([
    getUserNotifications(session.id, options),
    getUnreadNotificationCount(session.id),
  ]);

  return { notifications, unreadCount };
}

export async function markNotificationReadAction(notificationId: string) {
  const session = await getSession();
  if (!session) return { error: "Unauthorized" };

  await db.notification.updateMany({
    where: { id: notificationId, userId: session.id },
    data: { isRead: true },
  });

  revalidatePath("/notifications");
  return { success: true };
}

export async function markAllNotificationsReadAction() {
  const session = await getSession();
  if (!session) return { error: "Unauthorized" };

  await db.notification.updateMany({
    where: { userId: session.id, isRead: false },
    data: { isRead: true },
  });

  revalidatePath("/notifications");
  return { success: true };
}

export async function deleteNotificationAction(notificationId: string) {
  const session = await getSession();
  if (!session) return { error: "Unauthorized" };

  await db.notification.deleteMany({
    where: { id: notificationId, userId: session.id },
  });

  revalidatePath("/notifications");
  return { success: true };
}

export async function broadcastAnnouncementAction(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COMMITTEE") {
    return { error: "Unauthorized: Only Committee members can broadcast announcements." };
  }

  const title = formData.get("title")?.toString().trim() || "";
  const message = formData.get("message")?.toString().trim() || "";
  const targetRole = (formData.get("targetRole")?.toString() || "ALL") as "ALL" | "COMMITTEE" | "TEACHER" | "PARENT";
  const link = formData.get("link")?.toString().trim() || "";

  if (!title || title.length < 3) {
    return { error: "Announcement title must be at least 3 characters." };
  }
  if (!message || message.length < 5) {
    return { error: "Announcement message must be at least 5 characters." };
  }

  const result = await notifyAllUsers(targetRole, {
    title: `📢 Announcement: ${title}`,
    message,
    type: "BROADCAST",
    link: link || undefined,
  });

  await recordAuditLog({
    action: "BROADCAST_ANNOUNCEMENT",
    entityType: "NOTIFICATION",
    details: `${session.fullName} broadcasted announcement "${title}" to ${targetRole} (${result.count} recipients)`,
  });

  revalidatePath("/notifications");
  revalidatePath("/committee");
  return { success: true, count: result.count };
}
