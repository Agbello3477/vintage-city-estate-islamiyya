import { requireRole } from "@/lib/rbac";
import { db } from "@/lib/db";
import { FeeLedgerMatrix } from "@/components/fees/FeeLedgerMatrix";
import { formatStudentFeeRows } from "@/lib/fee-helpers";
import { formatCurrency } from "@/lib/utils";
import { Receipt, CheckCircle2, AlertCircle } from "lucide-react";
import { StatCard } from "@/components/analytics/StatCard";

export const dynamic = "force-dynamic";

export default async function CommitteeFeesPage() {
  await requireRole(["COMMITTEE"]);

  const students = await db.student.findMany({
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

  const formattedRows = formatStudentFeeRows(students);

  const totalPaidCount = formattedRows.reduce(
    (acc, row) => acc + row.terms.filter((t) => t.isPaid).length,
    0
  );
  const totalDueCount = formattedRows.reduce(
    (acc, row) => acc + row.terms.filter((t) => !t.isPaid).length,
    0
  );
  const totalRevenue = formattedRows.reduce(
    (acc, row) =>
      acc + row.terms.reduce((sum, t) => sum + t.amountPaid, 0) + (row.feeCredit || 0),
    0
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Termly Master Fee Ledger & Receipts</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Termly tuition tracking with installment payments, multi-term overhead credit, and automatic receipts
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Total Collected"
          value={formatCurrency(totalRevenue)}
          subtitle="Includes installments & overhead"
          icon={Receipt}
          variant="emerald"
        />
        <StatCard
          title="Cleared Term Badges"
          value={totalPaidCount}
          subtitle="Fully paid terms"
          icon={CheckCircle2}
          variant="sky"
        />
        <StatCard
          title="Pending / Partial Terms"
          value={totalDueCount}
          subtitle="Terms with outstanding balance"
          icon={AlertCircle}
          variant="rose"
        />
      </div>

      <FeeLedgerMatrix
        studentsData={formattedRows}
        canEdit={true}
        canReset={true}
        currentAcademicYear="2025/2026"
      />
    </div>
  );
}
