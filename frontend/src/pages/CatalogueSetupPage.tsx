import { useCallback, useEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { apiFetch, reportError } from "../lib/api";
import type { Notice } from "../types";
import ConfirmDetailsModal from "../components/ConfirmDetailsModal";

export type CatalogueMode = "lab-tests" | "services";

type CatalogueItem = {
  id: number;
  code: string;
  name: string;
  service_type: "LAB" | "IMAGING" | "OTHER";
  rate: number;
  department?: string | null;
  specimen_type?: string | null;
  turnaround_time?: string | null;
  active: boolean;
};

type Props = {
  mode: CatalogueMode;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  canEdit: boolean;
};

export default function CatalogueSetupPage({ mode, setNotice, canEdit }: Props) {
  const isLab = mode === "lab-tests";
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);

  const [name, setName] = useState("");
  const [rate, setRate] = useState("");
  const [serviceType, setServiceType] = useState<"LAB" | "IMAGING" | "OTHER">(isLab ? "LAB" : "OTHER");
  const [department, setDepartment] = useState("");
  const [specimenType, setSpecimenType] = useState("");
  const [turnaroundTime, setTurnaroundTime] = useState("");
  const [active, setActive] = useState(true);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const q = isLab ? "LAB" : "SERVICES";
      const res = await apiFetch<{ items?: CatalogueItem[] }>(`/api/lab-billing/catalogue?service_type=${q}`);
      setItems(Array.isArray(res?.items) ? res.items : []);
    } catch (err) {
      reportError(setNotice, err);
    } finally {
      setLoading(false);
    }
  }, [isLab, setNotice]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setRate("");
    setServiceType(isLab ? "LAB" : "OTHER");
    setDepartment("");
    setSpecimenType("");
    setTurnaroundTime("");
    setActive(true);
  };

  const [confirmOpen, setConfirmOpen] = useState(false);

  const handleSubmit = async (e: React.FormEvent | null, confirmed = false) => {
    e?.preventDefault();
    if (!canEdit) return;
    if (!name.trim()) {
      setNotice({ type: "warning", message: `${isLab ? "Test" : "Service"} name is required.` });
      return;
    }
    const parsedRate = Number(rate || 0);
    if (isNaN(parsedRate) || parsedRate < 0) {
      setNotice({ type: "warning", message: "Enter a valid non-negative rate." });
      return;
    }
    // The item is only saved (added or updated) after the user has reviewed the details.
    if (!confirmed) {
      setConfirmOpen(true);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        service_type: isLab ? "LAB" : serviceType,
        rate: parsedRate,
        department: department.trim() || null,
        specimen_type: isLab ? specimenType.trim() || null : null,
        turnaround_time: isLab ? turnaroundTime.trim() || null : null,
        active,
      };
      if (editingId != null) {
        await apiFetch(`/api/lab-billing/catalogue/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setNotice({ type: "success", message: `${name.trim()} updated.` });
      } else {
        await apiFetch("/api/lab-billing/catalogue", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setNotice({ type: "success", message: `${name.trim()} added.` });
      }
      setConfirmOpen(false);
      resetForm();
      await loadItems();
    } catch (err) {
      reportError(setNotice, err);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (item: CatalogueItem) => {
    setEditingId(item.id);
    setName(item.name || "");
    setRate(String(item.rate ?? 0));
    setServiceType(item.service_type || (isLab ? "LAB" : "OTHER"));
    setDepartment(item.department || "");
    setSpecimenType(item.specimen_type || "");
    setTurnaroundTime(item.turnaround_time || "");
    setActive(item.active !== false);
  };

  const handleDelete = async (item: CatalogueItem) => {
    if (!canEdit) return;
    if (!window.confirm(`Delete "${item.name}"?`)) return;
    try {
      await apiFetch(`/api/lab-billing/catalogue/${item.id}`, { method: "DELETE" });
      setNotice({ type: "success", message: `${item.name} removed.` });
      if (editingId === item.id) resetForm();
      await loadItems();
    } catch (err) {
      reportError(setNotice, err);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.name.toLowerCase().includes(q) ||
        (it.code || "").toLowerCase().includes(q) ||
        (it.department || "").toLowerCase().includes(q)
    );
  }, [items, search]);

  return (
    <div>

      {canEdit && (
        <form
          onSubmit={handleSubmit}
          style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 20, marginBottom: 20 }}
        >
          <h3 style={{ margin: "0 0 14px", fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
            {editingId != null ? `Edit ${isLab ? "Lab Test" : "Service"}` : `New ${isLab ? "Lab Test" : "Service"}`}
          </h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                {isLab ? "Test Name *" : "Service Name *"}
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isLab ? "e.g. Complete Blood Picture" : "e.g. ECG / Ultrasound"}
                style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
              />
            </div>

            {!isLab && (
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                  Category
                </label>
                <select
                  value={serviceType}
                  onChange={(e) => setServiceType(e.target.value as "IMAGING" | "OTHER")}
                  style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                >
                  <option value="OTHER">Hospital Service</option>
                  <option value="IMAGING">Imaging / Radiology</option>
                </select>
              </div>
            )}

            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                Rate (₹) *
              </label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                placeholder="e.g. 500"
                style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
              />
            </div>

            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                Department
              </label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder={isLab ? "e.g. Pathology" : "e.g. General / Radiology"}
                style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
              />
            </div>

            {isLab && (
              <>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                    Specimen Type
                  </label>
                  <input
                    type="text"
                    value={specimenType}
                    onChange={(e) => setSpecimenType(e.target.value)}
                    placeholder="e.g. EDTA Blood"
                    style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#334155", display: "block", marginBottom: 4 }}>
                    Turnaround Time
                  </label>
                  <input
                    type="text"
                    value={turnaroundTime}
                    onChange={(e) => setTurnaroundTime(e.target.value)}
                    placeholder="e.g. 4 hrs"
                    style={{ width: "100%", height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                  />
                </div>
              </>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 14, flexWrap: "wrap", gap: 10 }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, color: "#334155", cursor: "pointer" }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              Active
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              {editingId != null && (
                <button
                  type="button"
                  onClick={resetForm}
                  style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "#e2e8f0", color: "#334155", fontWeight: 600, cursor: "pointer" }}
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={saving}
                style={{ padding: "8px 20px", borderRadius: 8, border: "none", background: "#1B3B5A", color: "#fff", fontWeight: 700, cursor: saving ? "not-allowed" : "pointer" }}
              >
                {saving ? "Saving…" : editingId != null ? "Update" : isLab ? "Add Lab Test" : "Add Service"}
              </button>
            </div>
          </div>
        </form>
      )}
      <ConfirmDetailsModal
        open={confirmOpen}
        title={editingId != null ? (isLab ? "Confirm lab test update" : "Confirm service update") : (isLab ? "Confirm new lab test" : "Confirm new service")}
        confirmLabel={editingId != null ? "Confirm & Update" : "Confirm & Save"}
        busy={saving}
        details={[
          [isLab ? "Test name" : "Service name", name.trim()],
          ["Rate", `₹${rate || 0}`],
          ...(isLab ? [] : [["Service type", serviceType] as [string, string]]),
          ["Department", department.trim()],
          ...(isLab ? [["Specimen type", specimenType.trim()] as [string, string], ["Turnaround time", turnaroundTime.trim()] as [string, string]] : []),
          ["Active", active ? "Yes" : "No"],
        ]}
        onConfirm={() => void handleSubmit(null, true)}
        onCancel={() => setConfirmOpen(false)}
      />

      <div style={{ background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
            {isLab ? `Lab Tests (${filtered.length})` : `Services (${filtered.length})`}
          </h3>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${isLab ? "lab tests" : "services"}...`}
            style={{ width: 260, height: 36, padding: "0 12px", borderRadius: 8, border: "1px solid #cbd5e1" }}
          />
        </div>

        {loading ? (
          <p style={{ color: "#64748b", fontSize: 13 }}>Loading…</p>
        ) : filtered.length === 0 ? (
          <p style={{ color: "#64748b", fontSize: 13 }}>No items found.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
                  <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0" }}>Code</th>
                  <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0" }}>Name</th>
                  {!isLab && <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0" }}>Category</th>}
                  <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0" }}>Department</th>
                  {isLab && <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0" }}>Specimen / TAT</th>}
                  <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0", textAlign: "right" }}>Rate (₹)</th>
                  <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0" }}>Status</th>
                  {canEdit && <th style={{ padding: "8px 10px", borderBottom: "1px solid #e2e8f0", textAlign: "right" }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filtered.map((it) => (
                  <tr key={it.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "8px 10px", fontFamily: "monospace", fontSize: 12, color: "#475569" }}>{it.code}</td>
                    <td style={{ padding: "8px 10px", fontWeight: 600, color: "#0f172a" }}>{it.name}</td>
                    {!isLab && <td style={{ padding: "8px 10px", color: "#475569" }}>{it.service_type}</td>}
                    <td style={{ padding: "8px 10px", color: "#475569" }}>{it.department || "—"}</td>
                    {isLab && (
                      <td style={{ padding: "8px 10px", color: "#64748b", fontSize: 12 }}>
                        {[it.specimen_type, it.turnaround_time].filter(Boolean).join(" · ") || "—"}
                      </td>
                    )}
                    <td style={{ padding: "8px 10px", textAlign: "right", fontWeight: 700 }}>₹{Number(it.rate || 0).toLocaleString("en-IN")}</td>
                    <td style={{ padding: "8px 10px" }}>
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: it.active ? "#15803d" : "#64748b" }}>
                        {it.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    {canEdit && (
                      <td style={{ padding: "8px 10px", textAlign: "right" }}>
                        <div style={{ display: "inline-flex", gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => handleEdit(it)}
                            style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(it)}
                            style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #fecaca", background: "#fef2f2", color: "#dc2626", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
