import { useEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { apiFetch, reportError } from "../lib/api";
import type { Notice } from "../types";
import { Button, Modal } from "./ui";

type Props = {
  invoiceId: number | null;
  onClose: () => void;
  onSaved: (newDate?: string) => void;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
};

type ItemRow = { key: number; medicine_name: string; quantity: string; unit_price: string };
type PayRow = { key: number; mode: string; amount: string; reference: string };

type InventoryOption = {
  medicine_name: string;
  unit_price: number;
  qty_available: number;
};

type LoadedInvoice = {
  id: number;
  invoice_no: string;
  patient_id?: string | null;
  patient_name?: string | null;
  subtotal?: number;
  discount?: number;
  tax?: number;
  total_amount: number;
  paid_amount: number;
  due_amount: number;
  items: { id?: number; medicine_name: string; quantity: number; unit_price: number; amount: number }[];
  payments: { id: number; amount: number; payment_mode?: string; gateway_ref?: string | null }[];
};

const MODES = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "bank", label: "Bank" },
  { value: "insurance", label: "Insurance" },
];

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (v: number | string | null | undefined) =>
  `₹${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

let nextKey = 1;
const newItem = (): ItemRow => ({ key: nextKey++, medicine_name: "", quantity: "1", unit_price: "" });
const newPay = (mode = "cash", amount = ""): PayRow => ({ key: nextKey++, mode, amount, reference: "" });

export default function PharmacyBillEditModal({ invoiceId, onClose, onSaved, setNotice }: Props) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [invoice, setInvoice] = useState<LoadedInvoice | null>(null);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [discount, setDiscount] = useState("");
  const [tax, setTax] = useState("");
  const [payRows, setPayRows] = useState<PayRow[]>([]);
  const [payAutoSync, setPayAutoSync] = useState(false);
  const [reason, setReason] = useState("");
  const [billDate, setBillDate] = useState("");
  const [inventoryOptions, setInventoryOptions] = useState<InventoryOption[]>([]);
  const [activeRowKey, setActiveRowKey] = useState<number | null>(null);

  useEffect(() => {
    if (!invoiceId) {
      setInvoice(null);
      setActiveRowKey(null);
      return;
    }
    apiFetch<{ batches?: Array<{ medicine_name?: string; unit_price?: number; mrp?: number; qty_available?: number }> }>("/api/pharmacy/stock")
      .then((res) => {
        const byName = new Map<string, InventoryOption>();
        for (const b of res?.batches || []) {
          const name = String(b.medicine_name || "").trim();
          if (!name) continue;
          const key = name.toLowerCase();
          const existing = byName.get(key);
          const price = Number(b.mrp || b.unit_price || 0);
          const qty = Number(b.qty_available || 0);
          if (existing) {
            existing.qty_available += qty;
            if (!existing.unit_price && price > 0) existing.unit_price = price;
          } else {
            byName.set(key, { medicine_name: name, unit_price: price, qty_available: qty });
          }
        }
        setInventoryOptions(Array.from(byName.values()).sort((a, b) => a.medicine_name.localeCompare(b.medicine_name)));
      })
      .catch(() => {});
    let cancelled = false;
    setLoading(true);
    setInvoice(null);
    apiFetch<LoadedInvoice>(`/api/pharmacy/invoices/${invoiceId}`)
      .then((inv) => {
        if (cancelled) return;
        setInvoice(inv);
        setItems(
          inv.items?.length
            ? inv.items.map((it) => ({
                key: nextKey++,
                medicine_name: it.medicine_name,
                quantity: String(it.quantity),
                unit_price: String(it.unit_price),
              }))
            : [newItem()]
        );
        setDiscount(Number(inv.discount || 0) > 0 ? String(round2(Number(inv.discount))) : "");
        setTax(Number(inv.tax || 0) > 0 ? String(round2(Number(inv.tax))) : "");
        const singleFull = Number(inv.due_amount || 0) <= 0.005 && (inv.payments?.length || 0) <= 1;
        setPayAutoSync(singleFull);
        setPayRows(
          inv.payments?.length
            ? inv.payments.map((p) => ({
                key: nextKey++,
                mode: (p.payment_mode || "cash").toLowerCase(),
                amount: String(p.amount),
                reference: p.gateway_ref || "",
              }))
            : [newPay("cash", Number(inv.paid_amount || 0) > 0 ? String(round2(Number(inv.paid_amount))) : "")]
        );
        setReason("");
        const d = (inv as { created_at?: string | null }).created_at ? new Date(String((inv as { created_at?: string | null }).created_at).replace(" ", "T")) : new Date();
        const pad = (n: number) => String(n).padStart(2, "0");
        setBillDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
      })
      .catch((err) => {
        if (!cancelled) {
          reportError(setNotice, err as { message?: string; status?: number }, "Unable to load pharmacy bill.");
          onClose();
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [invoiceId]);

  const subtotal = useMemo(
    () => round2(items.reduce((t, r) => t + (Number(r.quantity) || 0) * (Number(r.unit_price) || 0), 0)),
    [items]
  );
  const discVal = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const taxVal = Math.max(0, Number(tax) || 0);
  const net = round2(subtotal - discVal + taxVal);
  const paying = round2(payRows.reduce((t, r) => t + (Number(r.amount) || 0), 0));

  useEffect(() => {
    if (!invoice || !payAutoSync) return;
    setPayRows((prev) => (prev.length === 1 ? [{ ...prev[0], amount: net > 0 ? String(net) : "" }] : prev));
  }, [net, invoice, payAutoSync]);

  const updateItem = (key: number, patch: Partial<ItemRow>) =>
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));

  const updatePay = (key: number, patch: Partial<PayRow>) => {
    setPayAutoSync(false);
    setPayRows((prev) => prev.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  };

  const handleSave = async () => {
    if (!invoice) return;
    const filled = items.filter((it) => it.medicine_name.trim());
    if (!filled.length) {
      setNotice({ type: "warning", message: "Add at least one medicine." });
      return;
    }
    const bad = filled.find((it) => !(Number(it.quantity) > 0) || Number(it.unit_price) < 0 || it.unit_price === "");
    if (bad) {
      setNotice({ type: "warning", message: `Enter a valid quantity and price for ${bad.medicine_name}.` });
      return;
    }
    if (paying > net + 0.005) {
      setNotice({ type: "warning", message: `Payments (${money(paying)}) exceed the updated bill total (${money(net)}).` });
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ invoice: LoadedInvoice }>(`/api/pharmacy/invoices/${invoice.id}`, {
        method: "PUT",
        body: JSON.stringify({
          items: filled.map((it) => ({
            medicine_name: it.medicine_name.trim(),
            quantity: Number(it.quantity),
            unit_price: Number(it.unit_price),
          })),
          discount: discVal,
          tax: taxVal,
          payments: payRows
            .filter((p) => Number(p.amount) > 0)
            .map((p) => ({ mode: p.mode, amount: Number(p.amount), reference: p.reference.trim() || undefined })),
          reason: reason.trim() || undefined,
          bill_date: billDate || undefined,
        }),
      });
      setNotice({
        type: "success",
        message: `Pharmacy bill ${res.invoice.invoice_no} updated · ${money(res.invoice.total_amount)} billed · ${money(res.invoice.paid_amount)} paid. Revenue dashboard has been adjusted.`,
      });
      onSaved(billDate || undefined);
      onClose();
    } catch (err) {
      reportError(setNotice, err as { message?: string; status?: number }, "Unable to update pharmacy bill.");
    } finally {
      setSaving(false);
    }
  };

  const diff = invoice ? round2(net - Number(invoice.total_amount || 0)) : 0;

  return (
    <Modal
      open={!!invoiceId}
      onClose={() => !saving && onClose()}
      title={invoice ? `Edit Pharmacy Bill · ${invoice.invoice_no}` : "Edit Pharmacy Bill"}
      className="ui-modal-wide"
    >
      {loading && <div style={{ padding: "1.5rem", textAlign: "center", color: "#64748b" }}>Loading bill details…</div>}
      {!loading && invoice && (
        <div>
          <div style={{ marginBottom: "12px", padding: "10px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px", fontSize: "12.5px", color: "#334155" }}>
            <div>
              <strong>{invoice.patient_name || invoice.patient_id || "Customer"}</strong>
              {invoice.patient_id ? ` (${invoice.patient_id})` : ""}
              {" · "}Previous total <strong>{money(invoice.total_amount)}</strong>
              {" · "}Paid <strong>{money(invoice.paid_amount)}</strong>
              {Number(invoice.due_amount || 0) > 0 && <> · Due <strong>{money(invoice.due_amount)}</strong></>}
            </div>
            <div style={{ color: "#64748b", marginTop: "2px" }}>
              Previous medicines: {invoice.items.map((it) => `${it.medicine_name} × ${it.quantity} (${money(it.amount)})`).join(", ") || "-"}
            </div>
          </div>

          <div style={{ overflow: "visible" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #e2e8f0", textAlign: "left", color: "#64748b" }}>
                  <th style={{ padding: "6px", width: "36px" }}>#</th>
                  <th style={{ padding: "6px" }}>Medicine Name</th>
                  <th style={{ padding: "6px", width: "90px" }}>Qty</th>
                  <th style={{ padding: "6px", width: "120px" }}>Unit Price (₹)</th>
                  <th style={{ padding: "6px", width: "110px", textAlign: "right" }}>Amount</th>
                  <th style={{ padding: "6px", width: "40px" }} />
                </tr>
              </thead>
              <tbody>
                {items.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: "12px 6px", textAlign: "center", color: "#64748b", fontSize: "12.5px" }}>
                      No medicines in list. Click <strong>+ Add medicine</strong> below to add a replacement.
                    </td>
                  </tr>
                )}
                {items.map((it, i) => {
                  const rowAmt = round2((Number(it.quantity) || 0) * (Number(it.unit_price) || 0));
                  const q = it.medicine_name.trim().toLowerCase();
                  const suggestions =
                    activeRowKey === it.key
                      ? inventoryOptions.filter((opt) => !q || opt.medicine_name.toLowerCase().includes(q)).slice(0, 8)
                      : [];
                  return (
                    <tr key={it.key} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "6px" }}>{i + 1}</td>
                      <td style={{ padding: "6px", position: "relative" }}>
                        <input
                          style={{ width: "100%", padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          value={it.medicine_name}
                          placeholder="Type medicine name..."
                          onFocus={() => setActiveRowKey(it.key)}
                          onBlur={() => {
                            window.setTimeout(() => {
                              setActiveRowKey((curr) => (curr === it.key ? null : curr));
                            }, 160);
                          }}
                          onChange={(e) => {
                            const val = e.target.value;
                            setActiveRowKey(it.key);
                            const exact = inventoryOptions.find(
                              (opt) => opt.medicine_name.toLowerCase() === val.trim().toLowerCase()
                            );
                            updateItem(
                              it.key,
                              exact && exact.unit_price > 0
                                ? { medicine_name: exact.medicine_name, unit_price: String(exact.unit_price) }
                                : { medicine_name: val }
                            );
                          }}
                        />
                        {activeRowKey === it.key && suggestions.length > 0 && (
                          <div
                            style={{
                              position: "absolute",
                              top: "100%",
                              left: "6px",
                              right: "6px",
                              background: "#fff",
                              border: "1px solid #cbd5e1",
                              borderRadius: "6px",
                              boxShadow: "0 8px 20px rgba(15,23,42,0.14)",
                              zIndex: 80,
                              maxHeight: "190px",
                              overflowY: "auto",
                            }}
                          >
                            {suggestions.map((opt) => (
                              <button
                                key={opt.medicine_name}
                                type="button"
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  updateItem(it.key, {
                                    medicine_name: opt.medicine_name,
                                    unit_price: opt.unit_price > 0 ? String(opt.unit_price) : it.unit_price,
                                  });
                                  setActiveRowKey(null);
                                }}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  width: "100%",
                                  padding: "7px 10px",
                                  border: "none",
                                  borderBottom: "1px solid #f1f5f9",
                                  background: "#fff",
                                  cursor: "pointer",
                                  textAlign: "left",
                                  fontSize: "12.5px",
                                  color: "#0f172a",
                                }}
                              >
                                <span style={{ fontWeight: 600 }}>{opt.medicine_name}</span>
                                <span style={{ fontSize: "11px", color: "#64748b" }}>
                                  ₹{opt.unit_price.toFixed(2)} · Stock: {opt.qty_available}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "6px" }}>
                        <input
                          style={{ width: "100%", padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          inputMode="decimal"
                          value={it.quantity}
                          onChange={(e) => updateItem(it.key, { quantity: e.target.value.replace(/[^0-9.]/g, "") })}
                        />
                      </td>
                      <td style={{ padding: "6px" }}>
                        <input
                          style={{ width: "100%", padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                          inputMode="decimal"
                          value={it.unit_price}
                          onChange={(e) => updateItem(it.key, { unit_price: e.target.value.replace(/[^0-9.]/g, "") })}
                        />
                      </td>
                      <td style={{ padding: "6px", textAlign: "right", fontWeight: 600 }}>{money(rowAmt)}</td>
                      <td style={{ padding: "6px" }}>
                        <button
                          type="button"
                          title="Remove medicine"
                          onClick={() => setItems((prev) => prev.filter((x) => x.key !== it.key))}
                          style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer" }}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "12px", flexWrap: "wrap", marginTop: "10px" }}>
            <button
              type="button"
              onClick={() => setItems((prev) => [...prev, newItem()])}
              style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer", fontSize: "12.5px", fontWeight: 600 }}
            >
              + Add medicine
            </button>
            <div style={{ display: "grid", gridTemplateColumns: "120px 120px", gap: "10px" }}>
              <label style={{ fontSize: "12px", color: "#475569" }}>
                Discount (₹)
                <input
                  style={{ width: "100%", marginTop: "3px", padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value.replace(/[^0-9.]/g, ""))}
                />
              </label>
              <label style={{ fontSize: "12px", color: "#475569" }}>
                GST / Tax (₹)
                <input
                  style={{ width: "100%", marginTop: "3px", padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={tax}
                  onChange={(e) => setTax(e.target.value.replace(/[^0-9.]/g, ""))}
                />
              </label>
            </div>
          </div>

          <div style={{ marginTop: "12px", padding: "10px 12px", background: "#f0fdfa", border: "1px solid #99f6e4", borderRadius: "8px", fontSize: "13px", display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
            <span>
              Updated Total: <strong>{money(net)}</strong>
              <span style={{ color: "#475569" }}> (Subtotal {money(subtotal)}{discVal > 0 ? ` - Discount ${money(discVal)}` : ""}{taxVal > 0 ? ` + Tax ${money(taxVal)}` : ""})</span>
            </span>
            <span style={{ color: diff === 0 ? "#475569" : diff > 0 ? "#047857" : "#b45309", fontWeight: 700 }}>
              Change: {diff >= 0 ? "+" : ""}{money(diff)}
            </span>
          </div>

          <div style={{ marginTop: "14px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "8px" }}>
              <span style={{ fontSize: "12.5px", fontWeight: 700, color: "#0f172a" }}>
                Payment adjustment (replaces previous payment in revenue)
              </span>
              {round2(net - paying) !== 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPayAutoSync(true);
                    setPayRows([{ key: nextKey++, mode: payRows[0]?.mode || "cash", amount: net > 0 ? String(net) : "", reference: payRows[0]?.reference || "" }]);
                  }}
                  style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid #0f766e", background: "#fff", color: "#0f766e", cursor: "pointer", fontSize: "12px", fontWeight: 700 }}
                >
                  Set paid = {money(net)}
                </button>
              )}
            </div>
            {payRows.map((p) => (
              <div key={p.key} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.2fr auto", gap: "8px", marginBottom: "8px", alignItems: "center" }}>
                <select
                  value={p.mode}
                  onChange={(e) => updatePay(p.key, { mode: e.target.value })}
                  style={{ padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                >
                  {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
                <input
                  value={p.amount}
                  inputMode="decimal"
                  placeholder="Amount"
                  onChange={(e) => updatePay(p.key, { amount: e.target.value.replace(/[^0-9.]/g, "") })}
                  style={{ padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                />
                <input
                  value={p.reference}
                  placeholder="Reference (optional)"
                  onChange={(e) => updatePay(p.key, { reference: e.target.value })}
                  style={{ padding: "6px 8px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                />
                <button
                  type="button"
                  disabled={payRows.length === 1}
                  onClick={() => {
                    setPayAutoSync(false);
                    setPayRows((prev) => prev.filter((x) => x.key !== p.key));
                  }}
                  style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer" }}
                >
                  ✕
                </button>
              </div>
            ))}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12.5px", color: "#475569" }}>
              <button
                type="button"
                onClick={() => {
                  setPayAutoSync(false);
                  setPayRows((prev) => [...prev, newPay("upi", net - paying > 0 ? String(round2(net - paying)) : "")]);
                }}
                style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer", fontSize: "12px" }}
              >
                + Add payment method
              </button>
              <span>
                Paying <strong style={{ color: "#0f172a" }}>{money(paying)}</strong> · Balance due{" "}
                <strong style={{ color: net - paying > 0.005 ? "#b45309" : "#047857" }}>{money(Math.max(0, net - paying))}</strong>
              </span>
            </div>
          </div>

          <div style={{ display: "flex", gap: "12px", marginTop: "12px", alignItems: "flex-start", flexWrap: "wrap" }}>
            <label style={{ display: "block", fontSize: "12.5px", color: "#475569" }}>
              Bill date
              <input
                type="date"
                style={{ display: "block", marginTop: "4px", padding: "7px 10px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                value={billDate}
                max={new Date().toLocaleDateString("en-CA")}
                onChange={(e) => setBillDate(e.target.value)}
              />
            </label>
            <label style={{ display: "block", flex: 1, minWidth: "260px", fontSize: "12.5px", color: "#475569" }}>
              Reason for edit (shown in revenue dashboard)
              <input
                style={{ width: "100%", marginTop: "4px", padding: "7px 10px", borderRadius: "6px", border: "1px solid #cbd5e1" }}
                placeholder="e.g. Wrong medicine or quantity entered"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
            <Button variant="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
            <Button variant="primary" onClick={() => void handleSave()} disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
