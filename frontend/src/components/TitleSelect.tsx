import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CSSProperties } from "react";
import { apiFetch } from "../lib/api";
import { Modal } from "./ui";

export type NameTitle = { title: string; gender: "" | "Male" | "Female" };

// Last list loaded from the server, so names can be split outside the component.
let known: NameTitle[] = [
  { title: "Mr.", gender: "Male" },
  { title: "Mrs.", gender: "Female" },
  { title: "Ms.", gender: "Female" },
];

/** Splits "Mr Ravi" into its configured title ("Mr.") and the rest of the name. */
export function splitTitle(fullName: string): { title: string; name: string } {
  const name = fullName.trim();
  // Longest first, so "Baby of" wins over "Baby".
  for (const item of [...known].sort((a, b) => b.title.length - a.title.length)) {
    const bare = item.title.replace(/\.+$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`^${bare}(?:\\.\\s*|\\s+)(.+)$`, "i").exec(name);
    if (match) return { title: item.title, name: match[1].trim() };
  }
  return { title: "", name };
}

type Props = {
  value: string;
  onChange: (title: string, gender: NameTitle["gender"]) => void;
  className?: string;
  style?: CSSProperties;
};

/** Title dropdown with a button to add or remove the hospital's titles. */
export default function TitleSelect({ value, onChange, className, style }: Props) {
  const [titles, setTitles] = useState<NameTitle[]>(known);
  const [managing, setManaging] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newGender, setNewGender] = useState<NameTitle["gender"]>("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const apply = (list: NameTitle[]) => {
    known = list;
    setTitles(list);
  };

  const request = useCallback(async (path: string, options?: RequestInit) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch<{ titles: NameTitle[] }>(`/api/registration/titles${path}`, options);
      apply(res.titles);
      return true;
    } catch (err) {
      setError((err as { message?: string })?.message || "Unable to update the titles.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void request("");
  }, [request]);

  const add = async () => {
    if (!newTitle.trim() || busy) return;
    if (await request("", { method: "POST", body: JSON.stringify({ title: newTitle, gender: newGender }) })) {
      setNewTitle("");
      setNewGender("");
    }
  };

  const fieldStyle: CSSProperties = { height: 36, padding: "0 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, background: "#ffffff" };

  return (
    <>
      <select
        value={value}
        aria-label="Title"
        className={className}
        style={style}
        onChange={(event) => onChange(event.target.value, titles.find((t) => t.title === event.target.value)?.gender || "")}
      >
        <option value="">Title</option>
        {/* A title removed from the list stays selectable on records that already use it. */}
        {value && !titles.some((t) => t.title === value) && <option value={value}>{value}</option>}
        {titles.map((t) => <option key={t.title} value={t.title}>{t.title}</option>)}
      </select>
      <button
        type="button"
        title="Manage titles"
        aria-label="Manage titles"
        onClick={() => { setError(""); setManaging(true); }}
        style={{ flexShrink: 0, width: 32, alignSelf: "stretch", borderRadius: 8, border: "1px solid #cbd5e1", background: "#ffffff", cursor: "pointer" }}
      >
        ⚙
      </button>
      {/* Portalled so it never sits inside the surrounding form. */}
      {managing && createPortal(
        <Modal open onClose={() => setManaging(false)} title="Manage Titles" className="ui-modal-compact">
          <ul style={{ listStyle: "none", margin: 0, padding: 0, maxHeight: 260, overflowY: "auto" }}>
            {titles.map((t) => (
              <li key={t.title} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid #e2e8f0" }}>
                <span><strong>{t.title}</strong> <span className="muted">{t.gender}</span></span>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove ${t.title}`}
                  onClick={() => void request(`?title=${encodeURIComponent(t.title)}`, { method: "DELETE" })}
                  style={{ border: "none", background: "none", color: "#b91c1c", cursor: "pointer", fontWeight: 600 }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <input
              value={newTitle}
              maxLength={15}
              placeholder="New title, e.g. Dr."
              aria-label="New title"
              onChange={(event) => setNewTitle(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void add(); } }}
              style={{ ...fieldStyle, flex: 1, minWidth: 0 }}
            />
            <select aria-label="Gender for new title" value={newGender} onChange={(event) => setNewGender(event.target.value as NameTitle["gender"])} style={{ ...fieldStyle, width: 130, flexShrink: 0 }}>
              <option value="">Any gender</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
            </select>
            <button type="button" disabled={busy || !newTitle.trim()} onClick={() => void add()} style={{ ...fieldStyle, background: "#1B3B5A", color: "#ffffff", fontWeight: 700, cursor: "pointer" }}>
              Add
            </button>
          </div>
          {error && <p role="alert" style={{ color: "#b91c1c", fontSize: 12, margin: "8px 0 0" }}>{error}</p>}
        </Modal>,
        document.body
      )}
    </>
  );
}
