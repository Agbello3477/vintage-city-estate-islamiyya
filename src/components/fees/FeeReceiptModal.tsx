"use client";

import React from "react";
import jsPDF from "jspdf";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { formatCurrency, formatDate, formatTime } from "@/lib/utils";
import {
  CheckCircle2,
  Download,
  Printer,
  Receipt,
  ShieldCheck,
} from "lucide-react";

export interface ReceiptAllocation {
  termIndex: number;
  termLabel: string;
  appliedAmount: number;
  termTotalDue: number;
  termPaidAfter: number;
  balanceAfter: number;
  status: "PAID" | "PARTIAL" | "DUE";
}

export interface FeeReceiptData {
  id: string;
  receiptNumber: string;
  studentName: string;
  admissionNumber: string;
  className: string;
  parentName: string;
  parentPhone: string | null;
  academicYear: string;
  amountPaid: number;
  paymentMethod: string;
  allocations: ReceiptAllocation[];
  overheadCredit: number;
  totalYearBalance: number;
  notes?: string | null;
  recordedByName: string;
  createdAt: string;
}

interface FeeReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  receipt: FeeReceiptData | null;
}

export function FeeReceiptModal({
  isOpen,
  onClose,
  receipt,
}: FeeReceiptModalProps) {
  if (!receipt) return null;

  const handleDownloadPDF = () => {
    const doc = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a5",
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    let y = 14;

    // Header banner
    doc.setFillColor(6, 78, 59); // emerald-900
    doc.rect(0, 0, pageWidth, 28, "F");

    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text("MADARASATUL ISLAMIYYA WA TARBIYYA", pageWidth / 2, 11, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text("OFFICIAL SCHOOL FEE PAYMENT RECEIPT", pageWidth / 2, 17, { align: "center" });

    doc.setFontSize(8);
    doc.setTextColor(167, 243, 208);
    doc.text(`Receipt No: ${receipt.receiptNumber}`, pageWidth / 2, 23, { align: "center" });

    y = 36;
    doc.setTextColor(30, 41, 59);

    // Receipt meta
    doc.setFontSize(8.5);
    doc.setFont("helvetica", "bold");
    doc.text("Date:", 12, y);
    doc.setFont("helvetica", "normal");
    doc.text(`${formatDate(receipt.createdAt)} ${formatTime(receipt.createdAt)}`, 36, y);

    doc.setFont("helvetica", "bold");
    doc.text("Method:", 85, y);
    doc.setFont("helvetica", "normal");
    doc.text(receipt.paymentMethod, 102, y);

    y += 6;
    doc.setFont("helvetica", "bold");
    doc.text("Session:", 12, y);
    doc.setFont("helvetica", "normal");
    doc.text(receipt.academicYear, 36, y);

    doc.setFont("helvetica", "bold");
    doc.text("Issued By:", 85, y);
    doc.setFont("helvetica", "normal");
    doc.text(receipt.recordedByName.slice(0, 22), 104, y);

    y += 5;
    doc.setDrawColor(226, 232, 240);
    doc.line(12, y, pageWidth - 12, y);

    // Student & Parent details
    y += 6;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("STUDENT & GUARDIAN DETAILS", 12, y);

    y += 5.5;
    doc.setFontSize(8.5);
    doc.setFont("helvetica", "bold");
    doc.text("Student:", 12, y);
    doc.setFont("helvetica", "normal");
    doc.text(`${receipt.studentName} (${receipt.admissionNumber})`, 36, y);

    y += 5;
    doc.setFont("helvetica", "bold");
    doc.text("Class:", 12, y);
    doc.setFont("helvetica", "normal");
    doc.text(receipt.className, 36, y);

    y += 5;
    doc.setFont("helvetica", "bold");
    doc.text("Parent:", 12, y);
    doc.setFont("helvetica", "normal");
    doc.text(
      `${receipt.parentName}${receipt.parentPhone ? ` (${receipt.parentPhone})` : ""}`,
      36,
      y
    );

    y += 6;
    doc.line(12, y, pageWidth - 12, y);

    // Allocation breakdown
    y += 6;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("PAYMENT ALLOCATION BREAKDOWN", 12, y);

    y += 5;
    doc.setFillColor(248, 250, 252);
    doc.rect(12, y, pageWidth - 24, 7, "F");
    doc.setFontSize(7.5);
    doc.text("TERM", 14, y + 4.8);
    doc.text("APPLIED", 52, y + 4.8);
    doc.text("TERM BAL.", 84, y + 4.8);
    doc.text("STATUS", 114, y + 4.8);

    y += 10;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);

    receipt.allocations.forEach((a) => {
      doc.text(a.termLabel, 14, y);
      doc.text(`NGN ${a.appliedAmount.toLocaleString()}`, 52, y);
      doc.text(`NGN ${a.balanceAfter.toLocaleString()}`, 84, y);
      doc.setFont("helvetica", "bold");
      doc.text(a.status, 114, y);
      doc.setFont("helvetica", "normal");
      y += 5.5;
    });

    if (receipt.overheadCredit > 0) {
      doc.setTextColor(6, 95, 70);
      doc.setFont("helvetica", "bold");
      doc.text("Overhead Credit", 14, y);
      doc.text(`NGN ${receipt.overheadCredit.toLocaleString()}`, 52, y);
      doc.text("CREDIT", 114, y);
      doc.setTextColor(30, 41, 59);
      y += 6;
    }

    y += 2;
    doc.line(12, y, pageWidth - 12, y);

    // Totals box
    y += 6;
    doc.setFillColor(236, 253, 245);
    doc.rect(12, y, pageWidth - 24, 16, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(6, 78, 59);
    doc.text(`AMOUNT PAID: NGN ${receipt.amountPaid.toLocaleString()}`, 16, y + 6.5);

    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Remaining Session Balance: NGN ${receipt.totalYearBalance.toLocaleString()}`,
      16,
      y + 12.5
    );

    if (receipt.notes) {
      y += 22;
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      doc.text(`Note: ${receipt.notes}`, 12, y, { maxWidth: pageWidth - 24 });
    }

    // Footer
    const footerY = doc.internal.pageSize.getHeight() - 12;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      "Official Electronic Fee Receipt • Powered by MaSha Tech Innovations",
      pageWidth / 2,
      footerY,
      { align: "center" }
    );

    doc.save(`${receipt.receiptNumber}_${receipt.studentName.replace(/\s+/g, "_")}.pdf`);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Official Fee Payment Receipt"
      subtitle={`Receipt No: ${receipt.receiptNumber}`}
      maxWidth="lg"
    >
      <div className="space-y-4">
        {/* Printable Receipt Card */}
        <div
          id="fee-receipt-printable"
          className="bg-white rounded-2xl border-2 border-emerald-700/30 overflow-hidden shadow-sm"
        >
          {/* Receipt Header */}
          <div className="bg-gradient-to-r from-emerald-950 via-emerald-900 to-emerald-950 text-white p-5 text-center space-y-1">
            <div className="flex items-center justify-center gap-2">
              <span className="text-xl">🕌</span>
              <h3 className="text-sm sm:text-base font-black tracking-wide uppercase">
                Madarasatul Islamiyya wa Tarbiyya
              </h3>
            </div>
            <p className="text-[10px] tracking-widest uppercase text-emerald-200 font-semibold">
              Official School Fee Payment Receipt
            </p>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-800/80 border border-emerald-600/50 text-xs font-mono font-bold text-amber-300 mt-1">
              <Receipt className="w-3.5 h-3.5" />
              <span>{receipt.receiptNumber}</span>
            </div>
          </div>

          {/* Student & Transaction Metadata */}
          <div className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Student Name
                </span>
                <span className="font-bold text-slate-900 text-sm">{receipt.studentName}</span>
                <span className="block font-mono text-[11px] text-emerald-800">
                  {receipt.admissionNumber} &bull; {receipt.className}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Parent / Guardian
                </span>
                <span className="font-bold text-slate-900">{receipt.parentName}</span>
                {receipt.parentPhone && (
                  <span className="block font-mono text-[11px] text-slate-500">
                    {receipt.parentPhone}
                  </span>
                )}
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Date & Time
                </span>
                <span className="font-mono font-medium text-slate-700">
                  {formatDate(receipt.createdAt)} &bull; {formatTime(receipt.createdAt)}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">
                  Method & Session
                </span>
                <span className="font-semibold text-slate-800">
                  {receipt.paymentMethod} &bull; {receipt.academicYear}
                </span>
              </div>
            </div>

            {/* Termly Allocation Table */}
            <div>
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
                Payment Allocation Breakdown
              </h4>
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] uppercase font-bold text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Term</th>
                      <th className="px-3 py-2">Applied</th>
                      <th className="px-3 py-2">Term Paid</th>
                      <th className="px-3 py-2">Term Bal.</th>
                      <th className="px-3 py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {receipt.allocations.map((a) => (
                      <tr key={a.termIndex}>
                        <td className="px-3 py-2 font-bold text-slate-800">{a.termLabel}</td>
                        <td className="px-3 py-2 font-mono font-semibold text-emerald-700">
                          {formatCurrency(a.appliedAmount)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {formatCurrency(a.termPaidAfter)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-600">
                          {formatCurrency(a.balanceAfter)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              a.status === "PAID"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {a.status}
                          </span>
                        </td>
                      </tr>
                    ))}

                    {receipt.overheadCredit > 0 && (
                      <tr className="bg-sky-50/70">
                        <td className="px-3 py-2 font-bold text-sky-900">Overhead Credit</td>
                        <td className="px-3 py-2 font-mono font-bold text-sky-800">
                          {formatCurrency(receipt.overheadCredit)}
                        </td>
                        <td className="px-3 py-2 text-slate-500" colSpan={2}>
                          Advance credit on student account
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800">
                            CREDIT
                          </span>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Summary Totals */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-emerald-50 border border-emerald-200">
              <div>
                <span className="text-[10px] uppercase font-bold text-emerald-700 block">
                  Total Paid (This Receipt)
                </span>
                <span className="text-xl font-black text-emerald-900 font-mono">
                  {formatCurrency(receipt.amountPaid)}
                </span>
              </div>
              <div className="sm:text-right">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">
                  Remaining Session Balance
                </span>
                <span
                  className={`text-base font-bold font-mono ${
                    receipt.totalYearBalance === 0 ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {formatCurrency(receipt.totalYearBalance)}
                </span>
              </div>
            </div>

            {receipt.notes && (
              <p className="text-xs text-slate-600 italic bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                Note: {receipt.notes}
              </p>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px] text-slate-400">
              <span className="flex items-center gap-1 text-emerald-800 font-medium">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Recorded by {receipt.recordedByName}</span>
              </span>
              <span>Powered by MaSha Tech Innovations</span>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-end gap-2 print:hidden">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer className="w-4 h-4" />
            <span>Print Receipt</span>
          </Button>
          <Button type="button" variant="primary" onClick={handleDownloadPDF}>
            <Download className="w-4 h-4" />
            <span>Download PDF Receipt</span>
          </Button>
        </div>
      </div>
    </Modal>
  );
}
