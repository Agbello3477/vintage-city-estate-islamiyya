import { requireRole } from "@/lib/rbac";
import { db } from "@/lib/db";
import { FeeLedgerMatrix } from "@/components/fees/FeeLedgerMatrix";
import { formatStudentFeeRows } from "@/lib/fee-helpers";

export const dynamic = "force-dynamic";

export default async function ParentFeesPage() {
  const user = await requireRole(["PARENT"]);

  const children = await db.student.findMany({
    where: { parentId: user.id },
    orderBy: { fullName: "asc" },
    include: {
      class: true,
      parent: true,
      feePayments: {
        orderBy: { termIndex: "asc" },
      },
      feeTransactions: {
        orderBy: { createdAt: "desc" },
      },
    },
  });

  const formattedRows = formatStudentFeeRows(children);

  return (
    <div className="space-y-6">
      <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
        <h2 className="text-xl font-bold text-slate-800">Termly Fee Status & Receipts</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          View termly tuition balances, installment progress, overhead credits, and download official PDF receipts
        </p>
      </div>

      <FeeLedgerMatrix
        studentsData={formattedRows}
        canEdit={false}
        canReset={false}
        currentAcademicYear="2025/2026"
      />
    </div>
  );
}
