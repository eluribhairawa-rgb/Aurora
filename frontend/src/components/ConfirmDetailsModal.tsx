type Props = {
  open: boolean;
  title: string;
  details: Array<[string, string]>;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** Asks the user to review the entered details before a new record is actually saved. */
export default function ConfirmDetailsModal({ open, title, details, confirmLabel = "Confirm & Save", busy, onConfirm, onCancel }: Props) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={busy ? undefined : onCancel}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", zIndex: 99999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ background: "#fff", borderRadius: 12, width: "100%", maxWidth: 460, padding: 22, boxShadow: "0 20px 50px rgba(15,23,42,0.3)" }}
      >
        <h3 style={{ margin: "0 0 4px", fontSize: 17, fontWeight: 800, color: "#0f172a" }}>{title}</h3>
        <p style={{ margin: "0 0 14px", fontSize: 12.5, color: "#64748b" }}>Please review the details below before saving.</p>
        <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, overflow: "hidden" }}>
          {details.map(([label, value], i) => (
            <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 16, padding: "9px 12px", fontSize: 13.5, background: i % 2 ? "#f8fafc" : "#fff" }}>
              <span style={{ color: "#475569" }}>{label}</span>
              <strong style={{ color: "#0f172a", textAlign: "right", wordBreak: "break-word" }}>{value || "-"}</strong>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
          <button type="button" onClick={onCancel} disabled={busy} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#fff", fontWeight: 600, cursor: "pointer" }}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: "#1B3B5A", color: "#fff", fontWeight: 700, cursor: "pointer" }}>
            {busy ? "Saving..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
