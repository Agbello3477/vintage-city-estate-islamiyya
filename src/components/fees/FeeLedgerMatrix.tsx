"use client";

import React, { useState, useTransition, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import { formatCurrency, formatDate, formatTime } from "@/lib/utils";
import { recordTermFeePaymentAction, resetTermFeeAction } from "@/lib/actions";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FeeReceiptModal, FeeReceiptData } from "@/components/fees/FeeReceiptModal";
import {
  CheckCircle,
  AlertCircle,
  Receipt,
  CreditCard,
  Download,
  FileSpreadsheet,
  Search,
  Filter,
  Clock,
  RotateCcw,
  PlusCircle,
  Wallet,
} from "lucide-react";
import { exportFeeLedgerToExcel, exportFeeLedgerToCSV } from "@/lib/export-utils";
import { Pagination } from "@/components/ui/Pagination";
import { toast } from "sonner";

export interface FeeTermItem {
  id?: string;
  termIndex: number; // 1, 2, 3
  totalDue: number;
  isPaid: boolean;
  amountPaid: number;
  paidAt: string | null;
}

export interface StudentFeeRow {
  studentId: string;
  studentName: string;
  admissionNumber: string;
  className: string;
  academicYear: string;
  parentName: string;
  parentPhone: string | null;
  feeCredit: number;
  terms: FeeTermItem[]; // 3 items: 1st Term, 2nd Term, 3rd Term
  transactions: FeeReceiptData[];
}

interface FeeLedgerMatrixProps {
  studentsData: StudentFeeRow[];
  canEdit?: boolean; // True for Committee & Teachers, False for Parents
  canReset?: boolean; // True for Committee only
  currentAcademicYear?: string;
}

const TERM_LABELS: Record<number, string> = {
  1: "1st Term",
  2: "2nd Term",
  3: "3rd Term",
};

export function FeeLedgerMatrix({
  studentsData,
  canEdit = false,
  canReset = false,
  currentAcademicYear = "2025/2026",
}: FeeLedgerMatrixProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedClass, setSelectedClass] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Payment Modal State
  const [paymentModal, setPaymentModal] = useState<{
    isOpen: boolean;
    student?: StudentFeeRow;
    startingTerm: number;
  }>({ isOpen: false, startingTerm: 1 });

  const [termFeeAmount, setTermFeeAmount] = useState<number>(15000);
  const [paymentAmount, setPaymentAmount] = useState<number>(15000);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "TRANSFER" | "POS" | "OTHER">("CASH");
  const [notes, setNotes] = useState("");

  // Automatic Receipt Modal State
  const [activeReceipt, setActiveReceipt] = useState<FeeReceiptData | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  // Student Receipts History Modal State
  const [historyModal, setHistoryModal] = useState<{
    isOpen: boolean;
    student?: StudentFeeRow;
  }>({ isOpen: false });

  const uniqueClasses = useMemo(() => {
    const classes = Array.from(new Set(studentsData.map((s) => s.className).filter(Boolean)));
    return classes.sort();
  }, [studentsData]);

  const filteredStudents = useMemo(() => {
    return studentsData.filter((s) => {
      const matchSearch =
        s.studentName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.admissionNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        s.parentName.toLowerCase().includes(searchTerm.toLowerCase());
      const matchClass = selectedClass === "ALL" || s.className === selectedClass;
      return matchSearch && matchClass;
    });
  }, [studentsData, searchTerm, selectedClass]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedClass]);

  const paginatedStudents = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredStudents.slice(start, start + pageSize);
  }, [filteredStudents, currentPage, pageSize]);

  const handleOpenPaymentModal = (student: StudentFeeRow, termIndex = 1) => {
    if (!canEdit) return;
    const term = student.terms.find((t) => t.termIndex === termIndex);
    const defaultFee = term?.totalDue || 15000;
    const remaining = Math.max(0, defaultFee - (term?.amountPaid || 0));

    setTermFeeAmount(defaultFee);
    setPaymentAmount(remaining > 0 ? remaining : defaultFee);
    setPaymentMethod("CASH");
    setNotes("");
    setPaymentModal({
      isOpen: true,
      student,
      startingTerm: termIndex,
    });
  };

  // Live allocation preview for installment + overhead/multi-term cascade
  const allocationPreview = useMemo(() => {
    if (!paymentModal.student) return { items: [], overheadCredit: 0 };

    let remaining = Number(paymentAmount) > 0 ? Number(paymentAmount) : 0;
    const items: Array<{
      termIndex: number;
      label: string;
      applied: number;
      newBalance: number;
      status: "PAID" | "PARTIAL";
    }> = [];

    for (let t = paymentModal.startingTerm; t <= 3; t++) {
      if (remaining <= 0) break;
      const existing = paymentModal.student.terms.find((item) => item.termIndex === t);
      const due = termFeeAmount > 0 ? termFeeAmount : existing?.totalDue || 15000;
      const paid = existing?.amountPaid || 0;
      const balance = Math.max(0, due - paid);
      if (balance <= 0) continue;

      const applied = Math.min(balance, remaining);
      const newBalance = Math.max(0, balance - applied);
      items.push({
        termIndex: t,
        label: TERM_LABELS[t],
        applied,
        newBalance,
        status: newBalance === 0 ? "PAID" : "PARTIAL",
      });
      remaining -= applied;
    }

    return { items, overheadCredit: remaining };
  }, [paymentModal.student, paymentModal.startingTerm, paymentAmount, termFeeAmount]);

  const handleConfirmPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModal.student) return;

    const amt = Number(paymentAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error("Please enter a valid payment amount greater than ₦0.");
      return;
    }

    startTransition(async () => {
      try {
        const res = await recordTermFeePaymentAction({
          studentId: paymentModal.student!.studentId,
          academicYear: paymentModal.student!.academicYear || currentAcademicYear || "2025/2026",
          startingTerm: paymentModal.startingTerm,
          amountPaid: amt,
          termFeeAmount,
          paymentMethod,
          notes,
        });

        if (res?.error) {
          toast.error(res.error);
        } else if (res?.receipt) {
          toast.success(
            `Payment recorded! Receipt ${res.receipt.receiptNumber} issued automatically.`
          );
          setPaymentModal({ isOpen: false, startingTerm: 1 });
          setActiveReceipt(res.receipt as FeeReceiptData);
          setIsReceiptOpen(true);
          router.refresh();
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to record fee payment");
      }
    });
  };

  const handleResetTerm = (termIndex: number) => {
    if (!paymentModal.student || !canReset) return;
    startTransition(async () => {
      try {
        const res = await resetTermFeeAction({
          studentId: paymentModal.student!.studentId,
          academicYear: paymentModal.student!.academicYear || currentAcademicYear || "2025/2026",
          termIndex,
        });
        if (res?.error) {
          toast.error(res.error);
        } else {
          toast.success(`${TERM_LABELS[termIndex]} reset to DUE.`);
          setPaymentModal({ isOpen: false, startingTerm: 1 });
          router.refresh();
        }
      } catch (err: any) {
        toast.error(err?.message || "Failed to reset term");
      }
    });
  };

  const getTermPillStyle = (term: FeeTermItem) => {
    if (term.isPaid) {
      return "bg-emerald-100 text-emerald-800 border-emerald-300";
    }
    if (term.amountPaid > 0) {
      return "bg-amber-100 text-amber-800 border-amber-300";
    }
    return "bg-rose-100 text-rose-800 border-rose-300";
  };

  return (
    <div className="space-y-4">
      {/* Search, Filters & Export Actions Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 bg-white rounded-2xl border border-slate-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 max-w-xl">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search by student name, admission no..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-all placeholder:text-slate-400"
            />
          </div>

          {uniqueClasses.length > 0 && (
            <div className="relative">
              <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <select
                value={selectedClass}
                onChange={(e) => setSelectedClass(e.target.value)}
                className="pl-8 pr-6 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium text-slate-700 cursor-pointer"
              >
                <option value="ALL">All Classes ({studentsData.length})</option>
                {uniqueClasses.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => exportFeeLedgerToExcel(filteredStudents)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold transition-all shadow-xs"
            title="Download full Termly Fee Ledger as Excel (.xlsx)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
            <span>Export Excel</span>
          </button>

          <button
            onClick={() => exportFeeLedgerToCSV(filteredStudents)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold transition-all shadow-xs"
            title="Download as CSV"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Legend Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-white rounded-xl border border-slate-200 text-xs">
        <div className="flex flex-wrap items-center gap-3 font-medium">
          <span className="flex items-center gap-1.5 text-emerald-700">
            <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" /> Paid
          </span>
          <span className="flex items-center gap-1.5 text-amber-700">
            <span className="w-3 h-3 rounded-full bg-amber-500 inline-block" /> Installment (Partial)
          </span>
          <span className="flex items-center gap-1.5 text-rose-700">
            <span className="w-3 h-3 rounded-full bg-rose-500 inline-block" /> Unpaid / Due
          </span>
          <span className="flex items-center gap-1.5 text-sky-700">
            <span className="w-3 h-3 rounded-full bg-sky-500 inline-block" /> Overhead Credit
          </span>
        </div>
        <span className="text-[11px] text-slate-500">
          {canEdit ? "Tap any term pill or Record Payment to issue an automatic receipt" : "Tap Receipts to view or download PDF"}
        </span>
      </div>

      {/* MOBILE CARD VIEW */}
      <div className="block lg:hidden space-y-4">
        {filteredStudents.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-xs text-slate-500">
            {searchTerm || selectedClass !== "ALL"
              ? "No students match your search criteria."
              : "No students registered in this class yet."}
          </div>
        ) : (
          paginatedStudents.map((student) => {
            const totalPaid = student.terms.reduce((acc, t) => acc + t.amountPaid, 0);
            const totalDue = student.terms.reduce((acc, t) => acc + t.totalDue, 0);
            const balance = Math.max(0, totalDue - totalPaid);

            return (
              <div
                key={student.studentId}
                className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900 text-sm">{student.studentName}</h4>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {student.admissionNumber} &bull; {student.className}
                    </p>
                    <p className="text-[10px] text-slate-400">Parent: {student.parentName}</p>
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold text-emerald-800 block">
                      Paid: {formatCurrency(totalPaid)}
                    </span>
                    <span className="text-[10px] font-semibold text-rose-600 block">
                      Bal: {formatCurrency(balance)}
                    </span>
                    {student.feeCredit > 0 && (
                      <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                        Credit: {formatCurrency(student.feeCredit)}
                      </span>
                    )}
                  </div>
                </div>

                {/* 3-Term Grid */}
                <div className="grid grid-cols-3 gap-2">
                  {student.terms.map((term) => (
                    <button
                      key={term.termIndex}
                      type="button"
                      onClick={() => handleOpenPaymentModal(student, term.termIndex)}
                      disabled={!canEdit}
                      className={`p-2 rounded-xl border text-center transition-all ${getTermPillStyle(
                        term
                      )} ${canEdit ? "active:scale-95 cursor-pointer" : "cursor-default"}`}
                    >
                      <span className="block text-[11px] font-bold">{TERM_LABELS[term.termIndex]}</span>
                      <span className="block text-[10px] font-mono mt-0.5">
                        {term.isPaid
                          ? "PAID"
                          : term.amountPaid > 0
                          ? `₦${term.amountPaid.toLocaleString()}`
                          : "DUE"}
                      </span>
                    </button>
                  ))}
                </div>

                {/* Action buttons */}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setHistoryModal({ isOpen: true, student })}
                    className="text-xs flex-1"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>Receipts ({student.transactions.length})</span>
                  </Button>
                  {canEdit && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => handleOpenPaymentModal(student, 1)}
                      className="text-xs flex-1"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>Record Payment</span>
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* DESKTOP MATRIX VIEW */}
      <div className="hidden lg:block bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3.5">Student Details</th>
                <th className="px-4 py-3.5">Class</th>
                <th className="px-3 py-3.5 text-center">1st Term</th>
                <th className="px-3 py-3.5 text-center">2nd Term</th>
                <th className="px-3 py-3.5 text-center">3rd Term</th>
                <th className="px-4 py-3.5 text-right">Paid / Balance</th>
                <th className="px-4 py-3.5 text-right">Receipts & Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-400">
                    {searchTerm || selectedClass !== "ALL"
                      ? "No students match your search criteria."
                      : "No students registered in this class yet."}
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((student) => {
                  const totalPaid = student.terms.reduce((acc, t) => acc + t.amountPaid, 0);
                  const totalDue = student.terms.reduce((acc, t) => acc + t.totalDue, 0);
                  const balance = Math.max(0, totalDue - totalPaid);

                  return (
                    <tr key={student.studentId} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-slate-800">{student.studentName}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {student.admissionNumber} &bull; {student.parentName}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-medium text-slate-700">
                        {student.className}
                      </td>
                      {student.terms.map((term) => (
                        <td key={term.termIndex} className="px-3 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleOpenPaymentModal(student, term.termIndex)}
                            disabled={!canEdit}
                            className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition-all min-w-[105px] ${getTermPillStyle(
                              term
                            )} ${
                              canEdit
                                ? "hover:scale-105 cursor-pointer shadow-xs"
                                : "cursor-default"
                            }`}
                          >
                            {term.isPaid ? (
                              <span className="flex items-center justify-center gap-1">
                                <CheckCircle className="w-3 h-3" />
                                <span>PAID</span>
                              </span>
                            ) : term.amountPaid > 0 ? (
                              <span>
                                ₦{term.amountPaid.toLocaleString()} / ₦
                                {term.totalDue.toLocaleString()}
                              </span>
                            ) : (
                              <span className="flex items-center justify-center gap-1">
                                <AlertCircle className="w-3 h-3" />
                                <span>DUE</span>
                              </span>
                            )}
                          </button>
                        </td>
                      ))}
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="font-bold text-emerald-800 font-mono">
                          {formatCurrency(totalPaid)}
                        </div>
                        <div className="text-[11px] font-mono text-rose-600 font-semibold">
                          Bal: {formatCurrency(balance)}
                        </div>
                        {student.feeCredit > 0 && (
                          <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                            Credit: {formatCurrency(student.feeCredit)}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap space-x-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setHistoryModal({ isOpen: true, student })}
                          className="text-[11px] py-1 px-2.5"
                        >
                          <Receipt className="w-3.5 h-3.5" />
                          <span>Receipts ({student.transactions.length})</span>
                        </Button>
                        {canEdit && (
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            onClick={() => handleOpenPaymentModal(student, 1)}
                            className="text-[11px] py-1 px-2.5"
                          >
                            <PlusCircle className="w-3.5 h-3.5" />
                            <span>Pay</span>
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {filteredStudents.length > 0 && (
        <Pagination
          currentPage={currentPage}
          totalItems={filteredStudents.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
          pageSizeOptions={[10, 25, 50, 100]}
        />
      )}

      {/* Record Installment / Multi-Term / Overhead Payment Modal */}
      <Modal
        isOpen={paymentModal.isOpen}
        onClose={() => setPaymentModal({ isOpen: false, startingTerm: 1 })}
        title="Record School Fee Payment"
        subtitle={
          paymentModal.student
            ? `${paymentModal.student.studentName} (${paymentModal.student.admissionNumber}) • Automatic Receipt will be issued`
            : ""
        }
        maxWidth="lg"
      >
        {paymentModal.student && (
          <form onSubmit={handleConfirmPayment} className="space-y-4">
            {/* Term Selection & Term Fee */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Starting Term
                </label>
                <select
                  value={paymentModal.startingTerm}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    setPaymentModal((prev) => ({ ...prev, startingTerm: t }));
                    const termObj = paymentModal.student?.terms.find((x) => x.termIndex === t);
                    const rem = Math.max(
                      0,
                      (termObj?.totalDue || termFeeAmount) - (termObj?.amountPaid || 0)
                    );
                    if (rem > 0) setPaymentAmount(rem);
                  }}
                  className="w-full text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500 font-semibold"
                >
                  {[1, 2, 3].map((t) => {
                    const termObj = paymentModal.student?.terms.find((x) => x.termIndex === t);
                    const paid = termObj?.amountPaid || 0;
                    const due = termObj?.totalDue || termFeeAmount;
                    const bal = Math.max(0, due - paid);
                    return (
                      <option key={t} value={t}>
                        {TERM_LABELS[t]} {bal === 0 ? "(PAID)" : `(Bal: ₦${bal.toLocaleString()})`}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Fee Per Term (₦)
                </label>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={termFeeAmount}
                  onChange={(e) => setTermFeeAmount(Number(e.target.value))}
                  className="w-full text-sm font-mono px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* Payment Amount + Quick Presets (Installment / Multi-Term / Overhead) */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Amount Paid Now (₦) — Supports Installment & Multi-Term Overhead
              </label>
              <input
                type="number"
                required
                min={1}
                step={50}
                value={paymentAmount}
                onChange={(e) => setPaymentAmount(Number(e.target.value))}
                className="w-full text-base font-mono font-bold px-3 py-2.5 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 text-emerald-900"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {(() => {
                  const curTerm = paymentModal.student.terms.find(
                    (x) => x.termIndex === paymentModal.startingTerm
                  );
                  const curBal = Math.max(
                    0,
                    (curTerm?.totalDue || termFeeAmount) - (curTerm?.amountPaid || 0)
                  );
                  const totalRemainingAllTerms = paymentModal.student.terms
                    .filter((t) => t.termIndex >= paymentModal.startingTerm)
                    .reduce(
                      (acc, t) =>
                        acc + Math.max(0, (t.totalDue || termFeeAmount) - t.amountPaid),
                      0
                    );

                  return (
                    <>
                      {curBal > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => setPaymentAmount(Math.round(curBal / 2))}
                            className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold"
                          >
                            Half Installment (₦{Math.round(curBal / 2).toLocaleString()})
                          </button>
                          <button
                            type="button"
                            onClick={() => setPaymentAmount(curBal)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold"
                          >
                            Full Term (₦{curBal.toLocaleString()})
                          </button>
                        </>
                      )}
                      {totalRemainingAllTerms > curBal && (
                        <button
                          type="button"
                          onClick={() => setPaymentAmount(totalRemainingAllTerms)}
                          className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-[11px] font-semibold"
                        >
                          Pay All Remaining Terms (₦{totalRemainingAllTerms.toLocaleString()})
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            {/* Live Allocation Preview */}
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5 text-xs">
              <div className="font-bold text-slate-700 flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-emerald-700" />
                <span>Automatic Allocation Preview</span>
              </div>
              {allocationPreview.items.length === 0 && allocationPreview.overheadCredit === 0 ? (
                <p className="text-slate-400 italic">Enter an amount to preview allocation.</p>
              ) : (
                <div className="space-y-1">
                  {allocationPreview.items.map((item) => (
                    <div key={item.termIndex} className="flex items-center justify-between">
                      <span className="font-medium text-slate-700">{item.label}</span>
                      <span className="font-mono">
                        <strong className="text-emerald-700">
                          +₦{item.applied.toLocaleString()}
                        </strong>{" "}
                        &rarr;{" "}
                        <span
                          className={
                            item.status === "PAID"
                              ? "text-emerald-700 font-bold"
                              : "text-amber-700 font-bold"
                          }
                        >
                          {item.status === "PAID"
                            ? "PAID"
                            : `PARTIAL (Bal: ₦${item.newBalance.toLocaleString()})`}
                        </span>
                      </span>
                    </div>
                  ))}
                  {allocationPreview.overheadCredit > 0 && (
                    <div className="flex items-center justify-between text-sky-800 font-semibold pt-1 border-t border-slate-200">
                      <span>Overhead Advance Credit</span>
                      <span className="font-mono">
                        +₦{allocationPreview.overheadCredit.toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Payment Method & Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as any)}
                  className="w-full text-sm px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="CASH">Cash</option>
                  <option value="TRANSFER">Bank Transfer</option>
                  <option value="POS">POS Terminal</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Remarks / Reference (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g., GTBank transfer ref..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full text-sm px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              {canReset ? (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => handleResetTerm(paymentModal.startingTerm)}
                  className="inline-flex items-center gap-1 text-xs text-rose-600 hover:text-rose-800 font-semibold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset {TERM_LABELS[paymentModal.startingTerm]} to DUE</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPaymentModal({ isOpen: false, startingTerm: 1 })}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" loading={isPending}>
                  <CreditCard className="w-4 h-4" />
                  <span>Confirm & Issue Receipt</span>
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Student Past Receipts History Modal */}
      <Modal
        isOpen={historyModal.isOpen}
        onClose={() => setHistoryModal({ isOpen: false })}
        title="Payment History & Official Receipts"
        subtitle={
          historyModal.student
            ? `${historyModal.student.studentName} (${historyModal.student.admissionNumber})`
            : ""
        }
        maxWidth="lg"
      >
        {historyModal.student && (
          <div className="space-y-3">
            {historyModal.student.transactions.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-sm">
                No fee payment receipts recorded for this student yet.
              </div>
            ) : (
              historyModal.student.transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-xs text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                        {tx.receiptNumber}
                      </span>
                      <span className="text-xs font-bold text-slate-900 font-mono">
                        {formatCurrency(tx.amountPaid)}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase bg-white px-2 py-0.5 rounded border border-slate-200">
                        {tx.paymentMethod}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>
                        {formatDate(tx.createdAt)} {formatTime(tx.createdAt)} &bull; By{" "}
                        {tx.recordedByName}
                      </span>
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setHistoryModal({ isOpen: false });
                      setActiveReceipt(tx);
                      setIsReceiptOpen(true);
                    }}
                    className="text-xs"
                  >
                    <Receipt className="w-3.5 h-3.5" />
                    <span>View / Download Receipt</span>
                  </Button>
                </div>
              ))
            )}
          </div>
        )}
      </Modal>

      {/* Automatic Receipt Modal */}
      <FeeReceiptModal
        isOpen={isReceiptOpen}
        onClose={() => setIsReceiptOpen(false)}
        receipt={activeReceipt}
      />
    </div>
  );
}
