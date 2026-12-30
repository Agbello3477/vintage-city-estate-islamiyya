import { requireRole } from "@/lib/rbac";
import { db } from "@/lib/db";
import { FeeLedgerMatrix } from "@/components/fees/FeeLedgerMatrix";
import { formatStudentFeeRows } from "@/lib/fee-helpers";

export const dynamic = "force-dynamic";

export default async function TeacherFeesPage() {
  const user = await requireRole(["TEACHER", "COMMITTEE"]);

  // Fetch only assigned classes for teachers (all classes for Committee)
  const assignedClasses = await db.class.findMany({
    where: user.role === "COMMITTEE" ? {} : { teacherId: user.id },
    orderBy: { name: "asc" },
    include: {
      students: {
        orderBy: { fullName: "asc" },
        include: {
          parent: true,
          feePayments: {
            orderBy: { termIndex: "asc" },
          },
          feeTransactions: {
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });

  const rawStudents = assignedClasses.flatMap((c) =>
    c.students.map((s) => ({
      ...s,
      className: c.name,
      academicYear: c.academicYear,
    }))
  );

  const formattedRows = formatStudentFeeRows(rawStudents);

  return (
    <div className="space-y-6">
      <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
        <h2 className="text-xl font-bold text-slate-800">Class Termly Fee Ledger & Receipts</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Record full, installment, or multi-term payments with automatic receipt generation
        </p>
      </div>

      <FeeLedgerMatrix
        studentsData={formattedRows}
        canEdit={true}
        canReset={user.role === "COMMITTEE"}
        currentAcademicYear="2025/2026"
      />
    </div>
  );
}
