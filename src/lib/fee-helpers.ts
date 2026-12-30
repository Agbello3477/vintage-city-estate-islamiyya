import { StudentFeeRow } from "@/components/fees/FeeLedgerMatrix";
import { FeeReceiptData, ReceiptAllocation } from "@/components/fees/FeeReceiptModal";

export function formatStudentFeeRows(students: any[]): StudentFeeRow[] {
  return students.map((s) => {
    const className = s.class?.name || s.className || "Unassigned";
    const academicYear = s.class?.academicYear || s.academicYear || "2025/2026";
    const paymentMap = new Map<number, any>(
      (s.feePayments || []).map((p: any) => [p.termIndex, p])
    );

    const terms = [1, 2, 3].map((termIndex) => {
      const payment = paymentMap.get(termIndex);
      const totalDue = payment?.totalDue && payment.totalDue > 0 ? payment.totalDue : 15000;
      const amountPaid = payment?.amountPaid ?? 0;
      const isPaid = payment?.isPaid ?? amountPaid >= totalDue;
      return {
        id: payment?.id,
        termIndex,
        totalDue,
        isPaid,
        amountPaid,
        paidAt: payment?.paidAt ? new Date(payment.paidAt).toISOString() : null,
      };
    });

    const totalYearBalance = terms.reduce(
      (acc, t) => acc + Math.max(0, t.totalDue - t.amountPaid),
      0
    );

    const transactions: FeeReceiptData[] = (s.feeTransactions || []).map((tx: any) => {
      let allocations: ReceiptAllocation[] = [];
      try {
        allocations = JSON.parse(tx.allocationJson || "[]");
      } catch {
        allocations = [];
      }
      return {
        id: tx.id,
        receiptNumber: tx.receiptNumber,
        studentName: s.fullName,
        admissionNumber: s.admissionNumber,
        className,
        parentName: s.parent?.fullName || "N/A",
        parentPhone: s.parent?.phoneNumber || null,
        academicYear: tx.academicYear,
        amountPaid: tx.amountPaid,
        paymentMethod: tx.paymentMethod,
        allocations,
        overheadCredit: tx.overheadCredit || 0,
        totalYearBalance,
        notes: tx.notes || null,
        recordedByName: tx.recordedByName || "Admin",
        createdAt: new Date(tx.createdAt).toISOString(),
      };
    });

    return {
      studentId: s.id,
      studentName: s.fullName,
      admissionNumber: s.admissionNumber,
      className,
      academicYear,
      parentName: s.parent?.fullName || "N/A",
      parentPhone: s.parent?.phoneNumber || null,
      feeCredit: s.feeCredit || 0,
      terms,
      transactions,
    };
  });
}
