import { useEffect, useMemo, useState } from "react";
import type { Dispatch, FormEvent, SetStateAction } from "react";
import { apiFetch, reportError } from "../lib/api";
import type { Notice, Patient } from "../types";
import { Modal } from "../components/ui";
import DateCalendarPicker from "../components/DateCalendarPicker";
import { printViaIframe } from "../lib/printViaIframe";
import { buildPrintDocumentHtml } from "../lib/printTemplates";
import { useDoctorDirectory } from "../lib/doctorDirectory";
import { applyDiscount, cleanAmount, cleanPercent } from "../lib/discount";
import "./billing/billingTheme.css";

// Lab & Diagnostics billing (billing only): write tests + amounts for a patient, take the
// amount in one or more payment modes, print. Bills are LAB invoices (backend lab_billing.py),
// so they also show in Billing > Patient Bills & Payments and in Patient Journey.

type Props = {
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  onNavigate?: (page: string) => void;
  canWrite: boolean;
  canEdit?: boolean;
  mode?: "lab" | "services";
  embedded?: boolean;
};

type TestRow = { key: number; test_name: string; amount: string };
type PayRow = { key: number; mode: string; amount: string; reference: string };

type BillRevision = {
  old_services: string;
  new_services: string;
  old_total: number;
  new_total: number;
  old_paid: number;
  new_paid: number;
  amount_diff: number;
  reason?: string | null;
  edited_by?: string | null;
  created_at?: string | null;
};

type LabBill = {
  id: number;
  invoice_no: string;
  patient_id: string;
  patient_name?: string | null;
  age?: number | null;
  gender?: string | null;
  phone?: string | null;
  doctor_name?: string | null;
  subtotal: number;
  discount: number;
  total_amount: number;
  paid_amount: number;
  due_amount: number;
  payment_status?: string | null;
  is_cancelled?: boolean;
  created_at?: string | null;
  created_by?: string | null;
  items: { test_name: string; amount: number }[];
  payments: { id: number; amount: number; mode: string; reference?: string | null; receipt_no?: string | null; created_at?: string | null }[];
  revision_count?: number;
  latest_revision?: BillRevision | null;
};

const MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank", label: "Bank transfer" },
];
const modeLabel = (m?: string | null) => MODES.find((x) => x.value === (m || "").toLowerCase())?.label || (m || "-").toUpperCase();
const money = (v: number | string | null | undefined) =>
  `₹${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const todayIso = () => new Date().toLocaleDateString("en-CA");
const fmtDateTime = (iso?: string | null) => {
  if (!iso) return "-";
  const d = new Date(iso.replace(" ", "T"));
  return Number.isNaN(d.getTime())
    ? iso
    : `${d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} ${d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
};
const patientFullName = (p?: Partial<Patient> | null) =>
  [p?.name, (p as any)?.middle_name, (p as any)?.last_name].filter(Boolean).join(" ").trim() || p?.patient_id || "";
const statusLabel = (b: LabBill) =>
  b.is_cancelled ? "Cancelled" : b.due_amount <= 0 ? "Paid" : b.paid_amount > 0 ? "Partly paid" : "Due";

let rowKey = 1;
const newTest = (): TestRow => ({ key: rowKey++, test_name: "", amount: "" });
const newPay = (mode = "cash", amount = ""): PayRow => ({ key: rowKey++, mode, amount, reference: "" });

/** Same template and letterhead as the Billing receipts; the print dialog saves it as PDF. */
export function printLabBill(bill: LabBill, mode: "lab" | "services" = "lab") {
  const isServices = mode === "services";
  const html = buildPrintDocumentHtml({
    title: `${isServices ? "Service Bill" : "Lab & Diagnostics Bill"} ${bill.invoice_no}`,
    subtitleLines: [
      isServices ? "HospAI · Service Billing" : "HospAI · Lab & Diagnostics",
      `Bill Date: ${fmtDateTime(bill.created_at)}`,
      `Status: ${statusLabel(bill)}`,
    ],
    meta: [
      { label: "Bill No", value: bill.invoice_no },
      { label: "Patient UHID", value: bill.patient_id || "-" },
      { label: "Patient Name", value: bill.patient_name || "-" },
      { label: "Age / Gender", value: `${bill.age ?? "-"} / ${bill.gender || "-"}` },
      { label: "Referred By", value: bill.doctor_name || "-" },
    ],
    columns: ["#", isServices ? "Service" : "Test / Service", "Amount (₹)"],
    rows: bill.items.map((it, i) => [i + 1, it.test_name, money(it.amount)]),
    totals: [
      { label: "Subtotal", value: money(bill.subtotal || bill.total_amount) },
      ...(bill.discount > 0 ? [{ label: "Discount", value: `- ${money(bill.discount)}` }] : []),
      { label: "Net amount", value: money(bill.total_amount) },
      { label: "Paid", value: money(bill.paid_amount) },
      { label: "Balance due", value: money(bill.due_amount), grand: true },
    ],
    sections: bill.payments.length
      ? [{
          title: "Payments received",
          columns: ["Date / Time", "Receipt No", "Mode", "Reference", "Amount (₹)"],
          rows: bill.payments.map((p) => [fmtDateTime(p.created_at), p.receipt_no || `PMT-${p.id}`, modeLabel(p.mode), p.reference || "-", money(p.amount)]),
          totals: [{ label: "Total received", value: money(bill.paid_amount) }],
        }]
      : [],
  });
  printViaIframe(`${html}<!--hospai-hide-report-row-->`);
}

function PaymentRows({ rows, setRows, due, disabled }: { rows: PayRow[]; setRows: Dispatch<SetStateAction<PayRow[]>>; due: number; disabled?: boolean }) {
  const paid = round2(rows.reduce((t, r) => t + (Number(r.amount) || 0), 0));
  const update = (key: number, patch: Partial<PayRow>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  return (
    <div>
      {rows.map((r, idx) => (
        <div key={r.key} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.2fr auto", gap: "8px", marginBottom: "8px", alignItems: "center" }}>
          <select className="billing-form-input" value={r.mode} disabled={disabled} aria-label={`Payment mode ${idx + 1}`}
                  onChange={(e) => update(r.key, { mode: e.target.value })}>
            {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
          <input className="billing-form-input" inputMode="decimal" placeholder="Amount" value={r.amount} disabled={disabled}
                 aria-label={`Amount ${idx + 1}`}
                 onChange={(e) => update(r.key, { amount: e.target.value.replace(/[^0-9.]/g, "") })} />
          <input className="billing-form-input" placeholder={r.mode === "cash" ? "Reference (optional)" : "Txn / UTR / last 4 digits"}
                 value={r.reference} disabled={disabled} aria-label={`Reference ${idx + 1}`}
                 onChange={(e) => update(r.key, { reference: e.target.value })} />
          <button type="button" className="billing-btn-table-outline" disabled={disabled || rows.length === 1}
                  onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))} aria-label="Remove payment line">✕</button>
        </div>
      ))}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
        <button type="button" className="billing-btn-table-outline" disabled={disabled}
                onClick={() => setRows((prev) => [...prev, newPay("upi", due - paid > 0 ? String(round2(due - paid)) : "")])}>
          + Add payment method
        </button>
        <div style={{ fontSize: "12.5px", color: "#475569" }}>
          Paying <strong style={{ color: "#0f172a" }}>{money(paid)}</strong>
          {" · "}Balance after payment{" "}
          <strong style={{ color: due - paid > 0.004 ? "#b45309" : "#047857" }}>{money(Math.max(0, due - paid))}</strong>
        </div>
      </div>
      {paid > due + 0.004 && (
        <div style={{ marginTop: "6px", fontSize: "12px", fontWeight: 600, color: "#b91c1c" }}>
          Payments are more than the amount due ({money(due)}).
        </div>
      )}
    </div>
  );
}

export default function LabBillingPage({ setNotice, onNavigate, canWrite, canEdit = false, mode = "lab", embedded = false }: Props) {
  const isServices = mode === "services";
  const { doctors } = useDoctorDirectory();

  // Patient
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<Patient[]>([]);
  const [patient, setPatient] = useState<Patient | null>(null);

  // Bill form
  const [tests, setTests] = useState<TestRow[]>([newTest()]);
  const [doctorName, setDoctorName] = useState("");
  const [discountPercent, setDiscountPercent] = useState("");
  const [discountFlat, setDiscountFlat] = useState("");
  const [payRows, setPayRows] = useState<PayRow[]>([newPay()]);
  const [saving, setSaving] = useState(false);

  // Bills list
  const [listDate, setListDate] = useState(todayIso());
  const [bills, setBills] = useState<LabBill[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [patientOnly, setPatientOnly] = useState(false);

  // Collect due
  const [collectBill, setCollectBill] = useState<LabBill | null>(null);
  const [collectRows, setCollectRows] = useState<PayRow[]>([newPay()]);
  const [collecting, setCollecting] = useState(false);

  // Edit bill
  const [editBill, setEditBill] = useState<LabBill | null>(null);
  const [editTests, setEditTests] = useState<TestRow[]>([]);
  const [editDoctor, setEditDoctor] = useState("");
  const [editDiscountPct, setEditDiscountPct] = useState("");
  const [editDiscountFlat, setEditDiscountFlat] = useState("");
  const [editPayRows, setEditPayRows] = useState<PayRow[]>([]);
  const [editPayAutoSync, setEditPayAutoSync] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editing, setEditing] = useState(false);
  const [catalogueTests, setCatalogueTests] = useState<Array<{ id: number; name: string; rate: number; active?: boolean }>>([]);

  useEffect(() => {
    const q = isServices ? "SERVICES" : "LAB";
    apiFetch<{ items?: Array<{ id: number; name: string; rate: number; active?: boolean }> }>(`/api/lab-billing/catalogue?service_type=${q}`)
      .then((res) => {
        setCatalogueTests((res?.items || []).filter((it) => it.active !== false));
      })
      .catch(() => {});
  }, [isServices]);

  const subtotal = useMemo(() => round2(tests.reduce((t, r) => t + (Number(r.amount) || 0), 0)), [tests]);
  const { pct, discount, net, flat } = applyDiscount(subtotal, discountPercent, discountFlat);
  const paying = round2(payRows.reduce((t, r) => t + (Number(r.amount) || 0), 0));

  // Keep a single untouched payment line equal to the net amount.
  useEffect(() => {
    setPayRows((prev) => (prev.length === 1 && !prev[0].reference ? [{ ...prev[0], amount: net > 0 ? String(net) : "" }] : prev));
  }, [net]);

  const loadBills = async () => {
    setListLoading(true);
    try {
      const params = new URLSearchParams();
      if (isServices) params.set("bill_type", "SERVICES");
      if (patientOnly && patient) params.set("patient_id", patient.patient_id);
      else params.set("date", listDate);
      const res = await apiFetch<{ bills?: LabBill[] }>(`/api/lab-billing/bills?${params.toString()}`);
      setBills(res.bills || []);
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number }, `Unable to load ${isServices ? "service" : "lab"} bills.`);
    } finally {
      setListLoading(false);
    }
  };
  useEffect(() => { void loadBills(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [listDate, patientOnly, patient?.patient_id, isServices]);

  const findPatient = async (e?: FormEvent) => {
    e?.preventDefault();
    const term = search.trim();
    if (!term) return;
    setSearching(true);
    setMatches([]);
    try {
      const res = await apiFetch<{ patients?: Patient[] }>(`/api/patients?q=${encodeURIComponent(term)}`);
      const list = res.patients || [];
      if (list.length === 0) setNotice({ type: "warning", message: `No registered patient found for "${term}".` });
      else if (list.length === 1) { setPatient(list[0]); setSearch(""); }
      else setMatches(list.slice(0, 8));
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number }, "Unable to search patients.");
    } finally {
      setSearching(false);
    }
  };

  const resetForm = () => {
    setTests([newTest()]);
    setDoctorName("");
    setDiscountPercent("");
    setDiscountFlat("");
    setPayRows([newPay()]);
  };

  const saveBill = async (andPrint: boolean) => {
    if (!patient) { setNotice({ type: "warning", message: "Select the patient first." }); return; }
    const filled = tests.filter((t) => t.test_name.trim() || t.amount);
    if (filled.length === 0) { setNotice({ type: "warning", message: `Add at least one ${isServices ? "service" : "test"} with its amount.` }); return; }
    const bad = filled.find((t) => !t.test_name.trim() || !(Number(t.amount) > 0));
    if (bad) { setNotice({ type: "warning", message: bad.test_name.trim() ? `Enter an amount for ${bad.test_name.trim()}.` : `Enter the ${isServices ? "service" : "test"} name for every amount.` }); return; }
    if (paying > net + 0.004) { setNotice({ type: "warning", message: `Payments (${money(paying)}) are more than the net amount (${money(net)}).` }); return; }
    setSaving(true);
    try {
      const res = await apiFetch<{ bill: LabBill }>("/api/lab-billing/bills", {
        method: "POST",
        body: JSON.stringify({
          bill_type: isServices ? "SERVICES" : "LAB",
          patient_id: patient.patient_id,
          doctor_name: doctorName.trim() || undefined,
          discount_percent: flat > 0 ? undefined : pct || undefined,
          discount_amount: flat > 0 ? flat : undefined,
          items: filled.map((t) => ({ test_name: t.test_name.trim(), amount: Number(t.amount) })),
          payments: payRows.filter((r) => Number(r.amount) > 0).map((r) => ({ mode: r.mode, amount: Number(r.amount), reference: r.reference.trim() || undefined })),
        }),
      });
      const bill = res.bill;
      setNotice({
        type: "success",
        message: `${isServices ? "Service bill" : "Lab bill"} ${bill.invoice_no} saved · ${money(bill.paid_amount)} received${bill.due_amount > 0 ? ` · ${money(bill.due_amount)} due` : ""}.`,
      });
      resetForm();
      void loadBills();
      if (andPrint) printLabBill(bill, mode);
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number }, `Unable to save the ${isServices ? "service" : "lab"} bill.`);
    } finally {
      setSaving(false);
    }
  };

  const openCollect = (bill: LabBill) => {
    setCollectBill(bill);
    setCollectRows([newPay("cash", String(round2(bill.due_amount)))]);
  };

  const submitCollect = async () => {
    if (!collectBill) return;
    const rows = collectRows.filter((r) => Number(r.amount) > 0);
    const total = round2(rows.reduce((t, r) => t + Number(r.amount), 0));
    if (!rows.length) { setNotice({ type: "warning", message: "Enter the amount received." }); return; }
    if (total > collectBill.due_amount + 0.004) { setNotice({ type: "warning", message: `Payments are more than the amount due (${money(collectBill.due_amount)}).` }); return; }
    setCollecting(true);
    try {
      const res = await apiFetch<{ bill: LabBill }>(`/api/lab-billing/bills/${collectBill.id}/payments`, {
        method: "POST",
        body: JSON.stringify({ payments: rows.map((r) => ({ mode: r.mode, amount: Number(r.amount), reference: r.reference.trim() || undefined })) }),
      });
      setNotice({ type: "success", message: `${money(total)} received for ${res.bill.invoice_no}.` });
      setCollectBill(null);
      void loadBills();
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number }, "Unable to record the payment.");
    } finally {
      setCollecting(false);
    }
  };

  const editSubtotal = useMemo(() => round2(editTests.reduce((t, r) => t + (Number(r.amount) || 0), 0)), [editTests]);
  const { pct: editPct, discount: editDiscount, net: editNet, flat: editFlat } = applyDiscount(editSubtotal, editDiscountPct, editDiscountFlat);
  const editPaying = round2(editPayRows.reduce((t, r) => t + (Number(r.amount) || 0), 0));

  // Keep a single payment line automatically synced to the updated net amount
  // when editing a bill that was paid in full (just like the create-bill form).
  useEffect(() => {
    if (!editBill || !editPayAutoSync) return;
    setEditPayRows((prev) =>
      prev.length === 1 ? [{ ...prev[0], amount: editNet > 0 ? String(editNet) : "" }] : prev
    );
  }, [editNet, editBill, editPayAutoSync]);

  const openEdit = (bill: LabBill) => {
    setEditBill(bill);
    setEditTests(
      bill.items.length
        ? bill.items.map((it) => ({ key: rowKey++, test_name: it.test_name, amount: String(it.amount) }))
        : [newTest()]
    );
    setEditDoctor(bill.doctor_name || "");
    const baseSub = Number(bill.subtotal || 0);
    setEditDiscountPct("");
    setEditDiscountFlat(baseSub > 0 && bill.discount > 0 ? String(round2(Number(bill.discount))) : "");
    const isSingleFullPayment = bill.due_amount <= 0.005 && bill.payments.length <= 1;
    setEditPayAutoSync(isSingleFullPayment);
    setEditPayRows(
      bill.payments.length
        ? bill.payments.map((p) => ({
            key: rowKey++,
            mode: (p.mode || "cash").toLowerCase(),
            amount: String(p.amount),
            reference: p.reference || "",
          }))
        : [newPay("cash", bill.paid_amount > 0 ? String(round2(bill.paid_amount)) : "")]
    );
    setEditReason("");
    const d = bill.created_at ? new Date(bill.created_at.replace(" ", "T")) : new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    setEditDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
  };

  const updateEditTest = (key: number, patch: Partial<TestRow>) =>
    setEditTests((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  const submitEdit = async (andPrint: boolean) => {
    if (!editBill) return;
    const filled = editTests.filter((t) => t.test_name.trim() || t.amount);
    if (filled.length === 0) {
      setNotice({ type: "warning", message: `Add at least one ${isServices ? "service" : "test"} with its amount.` });
      return;
    }
    const bad = filled.find((t) => !t.test_name.trim() || !(Number(t.amount) > 0));
    if (bad) {
      setNotice({
        type: "warning",
        message: bad.test_name.trim()
          ? `Enter an amount for ${bad.test_name.trim()}.`
          : `Enter the ${isServices ? "service" : "test"} name for every amount.`,
      });
      return;
    }
    if (editPaying > editNet + 0.004) {
      setNotice({
        type: "warning",
        message: `Payments (${money(editPaying)}) are more than the updated net amount (${money(editNet)}).`,
      });
      return;
    }
    setEditing(true);
    try {
      const res = await apiFetch<{ bill: LabBill }>(`/api/lab-billing/bills/${editBill.id}`, {
        method: "PUT",
        body: JSON.stringify({
          doctor_name: editDoctor.trim() || undefined,
          discount_percent: editFlat > 0 ? 0 : editPct || 0,
          discount_amount: editFlat > 0 ? editFlat : undefined,
          items: filled.map((t) => ({ test_name: t.test_name.trim(), amount: Number(t.amount) })),
          payments: editPayRows
            .filter((r) => Number(r.amount) > 0)
            .map((r) => ({ mode: r.mode, amount: Number(r.amount), reference: r.reference.trim() || undefined })),
          reason: editReason.trim() || undefined,
          bill_date: editDate || undefined,
        }),
      });
      const updated = res.bill;
      setNotice({
        type: "success",
        message: `Bill ${updated.invoice_no} updated · ${money(updated.total_amount)} billed · ${money(updated.paid_amount)} paid${updated.due_amount > 0 ? ` · ${money(updated.due_amount)} due` : ""}. Revenue dashboard has been adjusted.`,
      });
      setEditBill(null);
      // Follow the bill to the date it was saved under so it stays visible in the list.
      if (editDate && editDate !== listDate && !(patientOnly && patient)) setListDate(editDate);
      else void loadBills();
      if (andPrint) printLabBill(updated, mode);
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number }, `Unable to update the ${isServices ? "service" : "lab"} bill.`);
    } finally {
      setEditing(false);
    }
  };

  const updateTest = (key: number, patch: Partial<TestRow>) => setTests((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  const listTotals = useMemo(() => ({
    billed: round2(bills.reduce((t, b) => t + (b.is_cancelled ? 0 : b.total_amount), 0)),
    paid: round2(bills.reduce((t, b) => t + (b.is_cancelled ? 0 : b.paid_amount), 0)),
    due: round2(bills.reduce((t, b) => t + (b.is_cancelled ? 0 : b.due_amount), 0)),
  }), [bills]);

  const catalogueListId = isServices ? "service-billing-catalogue-items" : "lab-billing-catalogue-tests";

  return (
    <div className="billing-page-wrapper" style={embedded ? { padding: 0, background: "transparent", minHeight: "auto" } : undefined}>
      {!embedded && (
        <div className="billing-breadcrumbs">
          <span className="breadcrumb-link" onClick={() => onNavigate?.("dashboard")}>HospAI</span>
          <span className="separator">/</span>
          <span className="current">{isServices ? "Service Billing" : "Lab & Diagnostics"}</span>
        </div>
      )}

      <div className="billing-header-row">
        <div className="billing-title-block">
          <h1>{isServices ? "Service Billing" : "Lab & Diagnostics Billing"}</h1>
          <p>{isServices ? "Select services from Master Setup, collect payment in one or more modes and print the bill." : "Write the tests and amounts, collect payment in one or more modes and print the bill."}</p>
        </div>
      </div>

      {/* Patient */}
      {!patient ? (
        <form onSubmit={findPatient} className="billing-search-row">
          <div className="billing-search-input-box">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#94a3b8" strokeWidth="2">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input type="text" placeholder="Search patient by name, UHID or mobile" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <button type="submit" className="billing-btn-teal" disabled={searching || !search.trim()}>
            {searching ? "Searching…" : "Search"}
          </button>
        </form>
      ) : (
        <div className="billing-card" style={{ padding: "12px 16px", marginBottom: "16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: "15px", fontWeight: 800, color: "#0f172a" }}>{patientFullName(patient)}</div>
            <div style={{ fontSize: "12.5px", color: "#475569" }}>
              UHID {patient.patient_id} · {patient.age ?? "-"} / {patient.gender || "-"}{patient.phone ? ` · ${patient.phone}` : ""}
            </div>
          </div>
          <button type="button" className="billing-btn-outline" onClick={() => { setPatient(null); setPatientOnly(false); }}>Change patient</button>
        </div>
      )}
      {!patient && matches.length > 0 && (
        <div className="billing-card" style={{ padding: "6px 0", marginBottom: "16px" }}>
          {matches.map((m) => (
            <button key={m.patient_id} type="button" onClick={() => { setPatient(m); setMatches([]); setSearch(""); }}
                    style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 16px", background: "none", border: "none", cursor: "pointer", fontSize: "13px" }}>
              <strong>{patientFullName(m)}</strong> <span style={{ color: "#64748b" }}>· {m.patient_id} · {m.age ?? "-"} / {m.gender || "-"}{m.phone ? ` · ${m.phone}` : ""}</span>
            </button>
          ))}
        </div>
      )}

      <div className="billing-two-col-layout">
        {/* Tests */}
        <div className="billing-left-col">
          <div className="billing-card">
            <div className="billing-card-header"><h2 className="billing-card-title">{isServices ? "Services" : "Tests"}</h2></div>
            <div style={{ padding: "12px 16px" }}>
              <table className="billing-table" style={{ width: "100%" }}>
                <thead>
                  <tr><th style={{ width: "36px" }}>#</th><th>{isServices ? "Service name" : "Test name"}</th><th style={{ width: "150px" }}>Amount (₹)</th><th style={{ width: "44px" }} /></tr>
                </thead>
                <tbody>
                  {tests.map((t, i) => (
                    <tr key={t.key}>
                      <td>{i + 1}</td>
                      <td>
                        <input className="billing-form-input" list={catalogueListId} placeholder={isServices ? "e.g. ECG, Ultrasound, Dressing" : "e.g. CBC, Lipid profile, X-ray chest"} value={t.test_name}
                               disabled={!canWrite} aria-label={`${isServices ? "Service" : "Test"} name ${i + 1}`} maxLength={200}
                               onChange={(e) => {
                                 const val = e.target.value;
                                 const match = catalogueTests.find((ct) => ct.name.toLowerCase() === val.trim().toLowerCase());
                                 updateTest(t.key, match ? { test_name: match.name, amount: String(match.rate ?? "") } : { test_name: val });
                               }}
                               onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); setTests((prev) => [...prev, newTest()]); } }} />
                      </td>
                      <td>
                        <input className="billing-form-input" inputMode="decimal" placeholder="0.00" value={t.amount}
                               disabled={!canWrite} aria-label={`Amount ${i + 1}`}
                               onChange={(e) => updateTest(t.key, { amount: e.target.value.replace(/[^0-9.]/g, "") })} />
                      </td>
                      <td>
                        <button type="button" className="billing-btn-table-outline" disabled={!canWrite || tests.length === 1}
                                onClick={() => setTests((prev) => prev.filter((x) => x.key !== t.key))} aria-label={isServices ? "Remove service" : "Remove test"}>✕</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <datalist id={catalogueListId}>
                {catalogueTests.map((ct) => (
                  <option key={ct.id} value={ct.name} />
                ))}
              </datalist>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "16px", flexWrap: "wrap", marginTop: "12px" }}>
                <button type="button" className="billing-btn-table-outline" disabled={!canWrite} onClick={() => setTests((prev) => [...prev, newTest()])}>{isServices ? "+ Add service" : "+ Add test"}</button>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 110px 110px", gap: "10px", alignItems: "end", minWidth: "420px" }}>
                  <div className="billing-form-group" style={{ margin: 0 }}>
                    <label className="billing-form-label">Referred by (optional)</label>
                    <input className="billing-form-input" list="lab-billing-doctors" value={doctorName} disabled={!canWrite}
                           onChange={(e) => setDoctorName(e.target.value)} placeholder="Doctor name" />
                    <datalist id="lab-billing-doctors">
                      {doctors.map((d) => <option key={d.doctor_name} value={d.doctor_name} />)}
                    </datalist>
                  </div>
                  <div className="billing-form-group" style={{ margin: 0 }}>
                    <label className="billing-form-label">Discount (%)</label>
                    <input className="billing-form-input" inputMode="decimal" value={discountPercent} placeholder="0" disabled={!canWrite || subtotal <= 0}
                           onChange={(e) => { setDiscountPercent(cleanPercent(e.target.value)); setDiscountFlat(""); }} />
                  </div>
                  <div className="billing-form-group" style={{ margin: 0 }}>
                    <label className="billing-form-label">Flat Discount (₹)</label>
                    <input className="billing-form-input" inputMode="decimal" value={discountFlat} placeholder="0" disabled={!canWrite || subtotal <= 0}
                           onChange={(e) => { setDiscountFlat(cleanAmount(e.target.value)); setDiscountPercent(""); }} />
                  </div>
                </div>
              </div>
              <div style={{ marginTop: "14px", marginLeft: "auto", width: "280px", fontSize: "13px", color: "#334155" }}>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}><span>Subtotal</span><span>{money(subtotal)}</span></div>
                {discount > 0 && <div style={{ display: "flex", justifyContent: "space-between", padding: "4px 0" }}><span>Flat Discount ({flat > 0 ? money(flat) : `${pct}%`})</span><span>- {money(discount)}</span></div>}
                <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0 0", marginTop: "4px", borderTop: "2px solid #0f766e", fontWeight: 900, fontSize: "15px", color: "#0f172a" }}>
                  <span>Net payable</span><span>{money(net)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Payment */}
        <div className="billing-right-col">
          <div className="billing-card">
            <div className="billing-card-header"><h2 className="billing-card-title">Payment</h2></div>
            <div style={{ padding: "12px 16px" }}>
              <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#64748b" }}>
                Split the amount across modes if the patient pays part in cash and part by UPI or card. Leave a balance to collect later.
              </p>
              <PaymentRows rows={payRows} setRows={setPayRows} due={net} disabled={!canWrite} />
              <div style={{ display: "flex", gap: "8px", marginTop: "16px" }}>
                <button type="button" className="billing-btn-outline" style={{ flex: 1 }} disabled={!canWrite || saving || !patient} onClick={() => void saveBill(false)}>
                  {saving ? "Saving…" : "Save bill"}
                </button>
                <button type="button" className="billing-btn-teal" style={{ flex: 1 }} disabled={!canWrite || saving || !patient} onClick={() => void saveBill(true)}>
                  {saving ? "Saving…" : "Save & Print"}
                </button>
              </div>
              {!canWrite && <p style={{ marginTop: "8px", fontSize: "12px", color: "#b45309" }}>You can view {isServices ? "service" : "lab"} bills but not create them.</p>}
              {canWrite && !patient && <p style={{ marginTop: "8px", fontSize: "12px", color: "#64748b" }}>Search and select the patient to save the bill.</p>}
            </div>
          </div>
        </div>
      </div>

      {/* Bills list */}
      <div className="billing-card" style={{ marginTop: "16px" }}>
        <div className="billing-card-header" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <h2 className="billing-card-title">{patientOnly && patient ? `${isServices ? "Service" : "Lab"} bills · ${patientFullName(patient)}` : `${isServices ? "Service" : "Lab"} bills`}</h2>
          <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
            {patient && (
              <label style={{ fontSize: "12.5px", color: "#334155", display: "flex", alignItems: "center", gap: "6px" }}>
                <input type="checkbox" checked={patientOnly} onChange={(e) => setPatientOnly(e.target.checked)} />
                All bills of this patient
              </label>
            )}
            {!(patientOnly && patient) && <DateCalendarPicker variant="input" value={listDate} onChange={setListDate} style={{ width: "155px" }} />}
          </div>
        </div>
        <div className="billing-table-responsive" style={{ padding: "0 16px 12px" }}>
          {listLoading ? (
            <p style={{ color: "#64748b", fontSize: "13px", padding: "12px 0" }}>Loading…</p>
          ) : bills.length === 0 ? (
            <p style={{ color: "#94a3b8", fontSize: "13px", padding: "12px 0" }}>No {isServices ? "service" : "lab"} bills {patientOnly && patient ? "for this patient" : "on this date"}.</p>
          ) : (
            <table className="billing-table" style={{ width: "100%" }}>
              <thead>
                <tr><th>Date / Time</th><th>{isServices ? "Service Name" : "Test Name"}</th><th>Patient</th><th>Total</th><th>Paid</th><th>Due</th><th>Modes</th><th>Status</th><th style={{ textAlign: "right" }}>Actions</th></tr>
              </thead>
              <tbody>
                {bills.map((b) => (
                  <tr key={b.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDateTime(b.created_at)}</td>
                    <td style={{ fontWeight: 700, maxWidth: "260px" }} title={b.items.map((i) => i.test_name).join(", ")}>
                      <div>
                        {b.items.slice(0, 3).map((i) => i.test_name).join(", ") || "-"}{b.items.length > 3 ? ` +${b.items.length - 3}` : ""}
                      </div>
                      {b.latest_revision && (
                        <div
                          style={{ fontSize: "11px", fontWeight: 500, color: "#92400e", marginTop: "2px" }}
                          title={`Replaced "${b.latest_revision.old_services}" (${money(b.latest_revision.old_total)}) → "${b.latest_revision.new_services}" (${money(b.latest_revision.new_total)})${b.latest_revision.reason ? ` · ${b.latest_revision.reason}` : ""}`}
                        >
                          Edited: {b.latest_revision.old_services} → {b.latest_revision.new_services}
                        </div>
                      )}
                    </td>
                    <td>{b.patient_name || "-"}<div style={{ fontSize: "11px", color: "#64748b" }}>{b.patient_id}</div></td>
                    <td>{money(b.total_amount)}</td>
                    <td>{money(b.paid_amount)}</td>
                    <td style={{ color: b.due_amount > 0 ? "#b45309" : undefined, fontWeight: b.due_amount > 0 ? 700 : undefined }}>{money(b.due_amount)}</td>
                    <td>{[...new Set(b.payments.map((p) => modeLabel(p.mode)))].join(" + ") || "-"}</td>
                    <td>{statusLabel(b)}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {canEdit && !b.is_cancelled && (
                        <button type="button" className="billing-btn-table-outline" style={{ marginRight: "6px" }} onClick={() => openEdit(b)}>Edit</button>
                      )}
                      {canWrite && !b.is_cancelled && b.due_amount > 0 && (
                        <button type="button" className="billing-btn-table-outline" style={{ marginRight: "6px" }} onClick={() => openCollect(b)}>Collect due</button>
                      )}
                      <button type="button" className="billing-btn-table-outline" onClick={() => printLabBill(b, mode)}>Print</button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ fontWeight: 800 }}>
                  <td colSpan={3}>Total ({bills.length} bill{bills.length === 1 ? "" : "s"})</td>
                  <td>{money(listTotals.billed)}</td><td>{money(listTotals.paid)}</td><td>{money(listTotals.due)}</td><td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>

      <Modal open={!!collectBill} onClose={() => setCollectBill(null)} title={collectBill ? `Collect due · ${collectBill.invoice_no}` : ""}>
        {collectBill && (
          <div>
            <p style={{ margin: "0 0 12px", fontSize: "13px", color: "#334155" }}>
              {collectBill.patient_name} · Total {money(collectBill.total_amount)} · Paid {money(collectBill.paid_amount)} ·{" "}
              <strong>Due {money(collectBill.due_amount)}</strong>
            </p>
            <PaymentRows rows={collectRows} setRows={setCollectRows} due={collectBill.due_amount} />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
              <button type="button" className="billing-btn-outline" onClick={() => setCollectBill(null)}>Cancel</button>
              <button type="button" className="billing-btn-teal" disabled={collecting} onClick={() => void submitCollect()}>
                {collecting ? "Saving…" : "Record payment"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={!!editBill}
        onClose={() => setEditBill(null)}
        title={editBill ? `Edit bill · ${editBill.invoice_no}` : ""}
        className="ui-modal-wide"
      >
        {editBill && (
          <div>
            <div style={{ margin: "0 0 12px", padding: "10px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px", fontSize: "12.5px", color: "#334155" }}>
              <div>
                <strong>{editBill.patient_name || "-"}</strong> ({editBill.patient_id})
                {" · "}Previous total <strong>{money(editBill.total_amount)}</strong>
                {" · "}Paid <strong>{money(editBill.paid_amount)}</strong>
                {editBill.due_amount > 0 && <> · Due <strong>{money(editBill.due_amount)}</strong></>}
              </div>
              <div style={{ color: "#64748b", marginTop: "2px" }}>
                Previous {isServices ? "services" : "tests"}: {editBill.items.map((it) => `${it.test_name} (${money(it.amount)})`).join(", ") || "-"}
              </div>
            </div>

            <table className="billing-table" style={{ width: "100%" }}>
              <thead>
                <tr><th style={{ width: "36px" }}>#</th><th>{isServices ? "Service name" : "Test name"}</th><th style={{ width: "150px" }}>Amount (₹)</th><th style={{ width: "44px" }} /></tr>
              </thead>
              <tbody>
                {editTests.length === 0 && (
                  <tr>
                    <td colSpan={4} style={{ padding: "12px 6px", textAlign: "center", color: "#64748b", fontSize: "12.5px" }}>
                      {isServices ? "No services in list. Click + Add service below to add a replacement." : "No tests in list. Click + Add test below to add a replacement."}
                    </td>
                  </tr>
                )}
                {editTests.map((t, i) => (
                  <tr key={t.key}>
                    <td>{i + 1}</td>
                    <td>
                      <input
                        className="billing-form-input"
                        list={catalogueListId}
                        placeholder={isServices ? "Service name" : "Test name"}
                        value={t.test_name}
                        maxLength={200}
                        onChange={(e) => {
                          const val = e.target.value;
                          const match = catalogueTests.find((ct) => ct.name.toLowerCase() === val.trim().toLowerCase());
                          updateEditTest(t.key, match ? { test_name: match.name, amount: String(match.rate ?? "") } : { test_name: val });
                        }}
                      />
                    </td>
                    <td>
                      <input
                        className="billing-form-input"
                        inputMode="decimal"
                        placeholder="0.00"
                        value={t.amount}
                        onChange={(e) => updateEditTest(t.key, { amount: e.target.value.replace(/[^0-9.]/g, "") })}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="billing-btn-table-outline"
                        onClick={() => setEditTests((prev) => prev.filter((x) => x.key !== t.key))}
                        aria-label={isServices ? "Remove service" : "Remove test"}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "12px", flexWrap: "wrap", marginTop: "10px" }}>
              <button type="button" className="billing-btn-table-outline" onClick={() => setEditTests((prev) => [...prev, newTest()])}>
                {isServices ? "+ Add service" : "+ Add test"}
              </button>
              <div style={{ display: "grid", gridTemplateColumns: "150px 1fr 110px 110px", gap: "10px", minWidth: "420px" }}>
                <div className="billing-form-group" style={{ margin: 0 }}>
                  <label className="billing-form-label">Bill date</label>
                  <input className="billing-form-input" type="date" value={editDate} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setEditDate(e.target.value)} />
                </div>
                <div className="billing-form-group" style={{ margin: 0 }}>
                  <label className="billing-form-label">Referred by (optional)</label>
                  <input className="billing-form-input" list="lab-billing-doctors" value={editDoctor} onChange={(e) => setEditDoctor(e.target.value)} placeholder="Doctor name" />
                </div>
                <div className="billing-form-group" style={{ margin: 0 }}>
                  <label className="billing-form-label">Discount (%)</label>
                  <input className="billing-form-input" inputMode="decimal" value={editDiscountPct} placeholder="0" disabled={editSubtotal <= 0} onChange={(e) => { setEditDiscountPct(cleanPercent(e.target.value)); setEditDiscountFlat(""); }} />
                </div>
                <div className="billing-form-group" style={{ margin: 0 }}>
                  <label className="billing-form-label">Flat Discount (₹)</label>
                  <input className="billing-form-input" inputMode="decimal" value={editDiscountFlat} placeholder="0" disabled={editSubtotal <= 0} onChange={(e) => { setEditDiscountFlat(cleanAmount(e.target.value)); setEditDiscountPct(""); }} />
                </div>
              </div>
            </div>

            <div style={{ marginTop: "12px", padding: "10px 12px", background: "#f0fdfa", border: "1px solid #99f6e4", borderRadius: "8px", fontSize: "13px", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
              <span>
                Updated Net: <strong>{money(editNet)}</strong>
                {editDiscount > 0 && <span style={{ color: "#475569" }}> (Subtotal {money(editSubtotal)} - Discount {money(editDiscount)})</span>}
              </span>
              <span style={{ color: round2(editNet - editBill.total_amount) === 0 ? "#475569" : editNet > editBill.total_amount ? "#047857" : "#b45309", fontWeight: 700 }}>
                Change: {editNet - editBill.total_amount >= 0 ? "+" : ""}{money(editNet - editBill.total_amount)}
              </span>
            </div>

            <div style={{ marginTop: "14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "6px", flexWrap: "wrap" }}>
                <div style={{ fontSize: "12.5px", fontWeight: 700, color: "#0f172a" }}>
                  Payment adjustment (replaces previous payment in revenue)
                </div>
                {round2(editNet - editPaying) !== 0 && (
                  <button
                    type="button"
                    className="billing-btn-table-outline"
                    onClick={() => {
                      const modeToUse = editPayRows[0]?.mode || "cash";
                      const refToUse = editPayRows[0]?.reference || "";
                      setEditPayAutoSync(true);
                      setEditPayRows([{ key: rowKey++, mode: modeToUse, amount: editNet > 0 ? String(editNet) : "", reference: refToUse }]);
                    }}
                  >
                    Set paid = {money(editNet)}
                  </button>
                )}
              </div>
              <PaymentRows
                rows={editPayRows}
                setRows={(updater) => {
                  setEditPayAutoSync(false);
                  setEditPayRows(updater);
                }}
                due={editNet}
              />
            </div>

            <div className="billing-form-group" style={{ marginTop: "12px", marginBottom: 0 }}>
              <label className="billing-form-label">Reason for edit (shown in revenue dashboard)</label>
              <input
                className="billing-form-input"
                placeholder="e.g. Wrong service billed by mistake"
                value={editReason}
                maxLength={500}
                onChange={(e) => setEditReason(e.target.value)}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
              <button type="button" className="billing-btn-outline" onClick={() => setEditBill(null)} disabled={editing}>Cancel</button>
              <button type="button" className="billing-btn-outline" disabled={editing} onClick={() => void submitEdit(false)}>
                {editing ? "Saving…" : "Save changes"}
              </button>
              <button type="button" className="billing-btn-teal" disabled={editing} onClick={() => void submitEdit(true)}>
                {editing ? "Saving…" : "Save & Print"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
