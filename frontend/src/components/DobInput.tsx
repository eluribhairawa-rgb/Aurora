import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

const MIN_ISO = "1900-01-01";

function todayIso(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function toDisplay(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
}

/** Typed text to ISO date, or "" when it is not a complete, real date between 1900 and today. */
function toIso(text: string): string {
  const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text) || /^(\d{2})(\d{2})(\d{4})$/.exec(text);
  if (!match) return "";
  const [, d, m, y] = match;
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  // Rejects roll-overs such as 31-02-2000.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return "";
  return iso >= MIN_ISO && iso <= todayIso() ? iso : "";
}

type Props = {
  value: string; // ISO date or ""
  onChange: (iso: string) => void;
  className?: string;
  style?: CSSProperties;
};

/** Date of birth that can be typed as DD-MM-YYYY or picked from the browser's calendar. */
export default function DobInput({ value, onChange, className = "ui-input", style }: Props) {
  const [text, setText] = useState(() => toDisplay(value));
  const [error, setError] = useState("");
  const pickerRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Follow outside changes (patient loaded, form reset) without rewriting what is being typed.
    setText((current) => (value && toIso(current) === value.slice(0, 10) ? current : toDisplay(value)));
    setError("");
  }, [value]);

  const handleType = (raw: string) => {
    let next = raw.replace(/[^\d\-/.]/g, "").replace(/[-/.]{2,}/g, "-").slice(0, 10);
    if (next.length > text.length && /^(\d{2}|\d{1,2}[-/.]\d{2})$/.test(next)) next += "-";
    setText(next);
    setError("");
    const iso = toIso(next);
    if (iso) onChange(iso);
  };

  // An unfinished or impossible date falls back to the last accepted one, so it is never saved by accident.
  const handleBlur = () => {
    // Cleared only once the field is left empty, not while it is being retyped.
    if (!text) {
      if (value) onChange("");
      return;
    }
    const iso = toIso(text);
    if (iso) {
      setText(toDisplay(iso));
      return;
    }
    setText(toDisplay(value));
    setError(`"${text}" is not a valid date of birth. Use DD-MM-YYYY, not in the future.`);
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 6, alignItems: "center", position: "relative" }}>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="DD-MM-YYYY"
          aria-label="Date of Birth"
          aria-invalid={!!error}
          value={text}
          onChange={(event) => handleType(event.target.value)}
          onBlur={handleBlur}
          className={className}
          style={{ ...style, flex: 1, minWidth: 0 }}
        />
        <button
          type="button"
          title="Pick from calendar"
          aria-label="Pick date of birth from calendar"
          onClick={() => pickerRef.current?.showPicker?.()}
          style={{ border: "1px solid #cbd5e1", borderRadius: 8, background: "#fff", cursor: "pointer", alignSelf: "stretch", padding: "0 10px" }}
        >
          🗓️
        </button>
        <input
          ref={pickerRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          min={MIN_ISO}
          max={todayIso()}
          value={value ? value.slice(0, 10) : ""}
          onChange={(event) => onChange(event.target.value)}
          style={{ position: "absolute", right: 0, bottom: 0, width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
        />
      </div>
      {error && <p role="alert" style={{ color: "#b91c1c", fontSize: 12, margin: "4px 0 0" }}>{error}</p>}
    </div>
  );
}
