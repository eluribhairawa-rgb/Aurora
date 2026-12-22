import type React from "react";
import BrandLogo from "./BrandLogo";
import { fitMm, useBranding } from "../lib/branding";

// The printed A4 prescription. Doctor Prescription (print / Complete & Print / older
// prescriptions) and Patient Journey render this same sheet, so the document looks
// identical wherever it is printed or downloaded. Styles: .doctor-rx-sheet / .rx-sheet-*
// in styles.css, plus PRESCRIPTION_SHEET_PRINT_CSS for paper output.

export type PrescriptionSheetProps = {
  patientName: string;
  dateTimeText: string;
  patientUhid: string;
  tokenText: string;
  ageGenderText: string;
  doctorName: string;
  department: string;
  diagnosis: string;
  phone?: string;
  bloodGroup?: string;
  visitNo?: string | number;
  lmp?: string;
  edd?: string;
  bmi?: string;
  vitals?: { bp?: string; pulse?: string; temp?: string; weight?: string; spo2?: string; respRate?: string; height?: string; painScore?: string; bloodSugar?: string; bmi?: string; lmp?: string; edd?: string };
  labs?: { fbs?: string; ppbs?: string; hba1c?: string; tchol?: string; ldl?: string; tgl?: string; vitd?: string };
  medicines: Array<{ id?: string; medicine_name: string; dosage?: string; frequency?: string; duration?: string; instructions?: string }>;
  labTests?: string;
  advice?: string;
  followUpDate?: string;
  extraClass?: string;
  sheetRef?: React.RefObject<HTMLDivElement | null>;
};

function computeBmiText(heightRaw?: string, weightRaw?: string, explicitBmi?: string): string {
  if (explicitBmi && String(explicitBmi).trim()) return String(explicitBmi).trim();
  const h = parseFloat(String(heightRaw || "").replace(/[^0-9.]/g, ""));
  const w = parseFloat(String(weightRaw || "").replace(/[^0-9.]/g, ""));
  if (h > 0 && w > 0) {
    const hMeters = h > 3 ? h / 100 : h;
    if (hMeters > 0) return (w / (hMeters * hMeters)).toFixed(2);
  }
  return "";
}

function formatDateOnly(dateTimeText?: string): string {
  const raw = String(dateTimeText || "").split("•")[0].trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return raw || "—";
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00`);
  if (Number.isNaN(d.getTime())) return raw;
  const mon = d.toLocaleString("en-IN", { month: "short" });
  return `${m[3]}-${mon}-${m[1]}`;
}

function compactAgeGender(ageGenderText?: string, bloodGroup?: string): string {
  const raw = String(ageGenderText || "").replace(/\s*Years\b/i, "y").replace(/\s*\/\s*/g, ", ").trim();
  const parts = raw && raw !== "—" ? [raw] : [];
  if (bloodGroup && String(bloodGroup).trim()) parts.push(String(bloodGroup).trim());
  return parts.join(", ");
}

function withUnit(val: string | undefined, unit: string): string {
  const s = String(val || "").trim();
  if (!s) return "";
  return s.toLowerCase().includes(unit.toLowerCase()) ? s : `${s} ${unit}`;
}

/** Sheet vitals for a saved prescription, from the record returned by /api/prescriptions. */
export function recordedVitals(r: Record<string, unknown> | null | undefined): PrescriptionSheetProps["vitals"] {
  if (!r) return undefined;
  const text = (key: string, suffix = "") => {
    const value = r[key];
    return value === null || value === undefined || value === "" ? "" : `${value}${suffix}`;
  };
  return {
    bp: text("bp"), pulse: text("pulse"), temp: text("temperature", " °F"), weight: text("weight"),
    height: text("height"), spo2: text("spo2", "%"), respRate: text("respiratory_rate", " /min"),
    painScore: text("pain_score"), bloodSugar: text("blood_sugar", " mg/dL"),
  };
}

export default function PrescriptionSheet(opts: PrescriptionSheetProps) {
  const docBrand = useBranding();

  const validMeds = (opts.medicines || []).filter((m) => (m.medicine_name || "").trim());
  const v = opts.vitals || {};
  const l = opts.labs || {};
  return (
    <div className={`doctor-rx-sheet ${opts.extraClass || ""}`} ref={opts.sheetRef}>
      {/* Sheet Header */}
      <div className="rx-sheet-header">
        {(() => {
          const titleText = (docBrand?.hospital_title || "").trim();
          const lines = titleText.replace(/\\n/g, "\n").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          const maxLineLen = lines.length ? Math.max(...lines.map((l) => l.length)) : 0;
          const customPt = docBrand?.title_font_size_pt ? Number(docBrand.title_font_size_pt) : null;
          const fontSizePt = (customPt && customPt >= 6 && customPt <= 36)
            ? customPt
            : (maxLineLen <= 20 ? 18 : maxLineLen <= 32 ? 15.5 : maxLineLen <= 48 ? 13.5 : maxLineLen <= 65 ? 11.5 : 10);
          const hasLogo = !!docBrand?.logo?.data_uri;
          const align = docBrand?.logo_alignment || "left";
          const titleAlign = titleText ? (docBrand?.title_alignment || "center") : (hasLogo ? "left" : "center");
          const titleFlexAlign = titleAlign === "left" ? "flex-start" : titleAlign === "right" ? "flex-end" : "center";
          const titleCol = (
            <div
              className="rx-sheet-title-col"
              style={{
                flex: 1,
                minWidth: 0,
                width: align === "center" ? "100%" : undefined,
                textAlign: titleAlign,
                alignItems: titleFlexAlign,
                position: "relative",
                left: titleText ? `${docBrand?.title_offset_x_mm ?? 0}mm` : undefined,
                top: titleText ? `${docBrand?.title_offset_y_mm ?? 0}mm` : undefined,
              }}
            >
              {titleText ? (
                <div className="rx-sheet-brand-name" style={{ display: "flex", flexDirection: "column", alignItems: titleFlexAlign, gap: "1mm", maxWidth: "100%" }}>
                  {lines.length > 1 ? (
                    lines.map((l, idx) => (
                      <div
                        key={idx}
                        style={{
                          fontSize: `${idx === 0 ? fontSizePt : Math.max(fontSizePt - 3, 9.5)}pt`,
                          fontWeight: docBrand?.title_bold === false ? 400 : 800,
                          color: "#000",
                          textTransform: "uppercase",
                          lineHeight: 1.25,
                          letterSpacing: "-0.2px",
                          overflowWrap: "break-word",
                        }}
                      >
                        {l}
                      </div>
                    ))
                  ) : (
                    <div
                      style={{
                        fontSize: `${fontSizePt}pt`,
                        fontWeight: docBrand?.title_bold === false ? 400 : 800,
                        color: "#000",
                        textTransform: "uppercase",
                        lineHeight: 1.25,
                        letterSpacing: "-0.2px",
                        overflowWrap: "break-word",
                      }}
                    >
                      {titleText}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="rx-sheet-brand-name" style={{ fontSize: "18pt", fontWeight: 800, color: "#000", lineHeight: 1.25 }}>
                    Hosp<span className="brand-red">AI</span>
                  </div>
                  <div className="rx-sheet-brand-sub">MULTISPECIALITY HOSPITAL & RESEARCH CENTRE</div>
                </>
              )}
            </div>
          );
          if (!hasLogo) {
            if (titleText) return <div className="rx-sheet-logo-group" style={{ width: "100%", justifyContent: "center" }}>{titleCol}</div>;
            return (
              <div className="rx-sheet-logo-group">
                <BrandLogo className="brand-logo-img" />
                {titleCol}
              </div>
            );
          }
          const [lw, lh] = fitMm(docBrand!.logo!.width_px, docBrand!.logo!.height_px, docBrand!.logo_box_mm[0], docBrand!.logo_box_mm[1], docBrand!.auto_fit_scaling);
          const safeOffsetY = Math.max(docBrand!.logo_offset_y_mm ?? 0, -2.5);
          const logoImg = (
            <img
              src={docBrand!.logo!.data_uri}
              alt={docBrand!.hospital_title || "Hospital logo"}
              style={{ display: "block", width: `${lw}mm`, height: `${lh}mm`, maxWidth: "100%", objectFit: "contain", position: "relative", left: `${docBrand!.logo_offset_x_mm ?? 0}mm`, top: `${safeOffsetY}mm` }}
            />
          );
          const slot = (justify: string) => (
            <div style={{ flex: "0 1 auto", maxWidth: "38%", width: `${lw}mm`, display: "flex", alignItems: "center", justifyContent: justify, overflow: "visible" }}>
              {logoImg}
            </div>
          );
          const wrap: React.CSSProperties = { width: "100%", display: "flex", alignItems: "center", gap: "3mm", padding: "2.5mm 0", overflow: "visible" };
          if (!titleText) {
            const j = align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start";
            return <div style={{ ...wrap, justifyContent: j }}>{logoImg}</div>;
          }
          if (align === "center") {
            return <div style={{ ...wrap, flexDirection: "column", justifyContent: "center" }}>{logoImg}{titleCol}</div>;
          }
          if (align === "right") {
            return <div style={{ ...wrap, justifyContent: "space-between" }}>{titleCol}{slot("flex-end")}</div>;
          }
          return <div style={{ ...wrap, justifyContent: "space-between" }}>{slot("flex-start")}{titleCol}</div>;
        })()}
      </div>

      <div className="rx-sheet-divider"></div>

      {/* Patient Details (provided compact clinical format) */}
      {(() => {
        const summaryMeta = compactAgeGender(opts.ageGenderText, opts.bloodGroup);
        const visitVal = opts.visitNo ?? (String(opts.tokenText || "").replace(/^#?\s*Token\s*/i, "").trim() || "—");
        const dateVal = formatDateOnly(opts.dateTimeText);
        const bmiVal = computeBmiText(v.height, v.weight, opts.bmi || v.bmi);
        const lmpVal = opts.lmp || v.lmp || "";
        const eddVal = opts.edd || v.edd || "";
        const hasVitals = !!(v.bp || v.pulse || v.height || v.weight || bmiVal || lmpVal || eddVal || v.temp || v.spo2 || v.respRate || v.painScore || v.bloodSugar);

        return (
          <>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "16px",
                fontSize: "12.5px",
                lineHeight: 1.55,
                color: "#0f172a",
                padding: "4px 2px 6px",
              }}
            >
              <div style={{ display: "grid", gridTemplateColumns: "48px auto 1fr", columnGap: "4px", rowGap: "1px" }}>
                <span style={{ fontWeight: 700, color: "#1e293b" }}>Name</span>
                <span style={{ fontWeight: 700 }}>:</span>
                <span style={{ fontWeight: 800, color: "#0f172a", textTransform: "uppercase" }}>
                  {opts.patientName || "—"}
                  {summaryMeta ? <span style={{ fontWeight: 700, textTransform: "none" }}> ({summaryMeta})</span> : null}
                </span>

                <span style={{ fontWeight: 700, color: "#1e293b" }}>Phone</span>
                <span style={{ fontWeight: 700 }}>:</span>
                <span style={{ fontWeight: 600 }}>{opts.phone || "—"}</span>

                <span style={{ fontWeight: 700, color: "#1e293b" }}>ID</span>
                <span style={{ fontWeight: 700 }}>:</span>
                <span style={{ fontWeight: 800, color: "#0f172a" }}>{opts.patientUhid || "—"}</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "44px auto 1fr", columnGap: "4px", rowGap: "1px", textAlign: "left", whiteSpace: "nowrap" }}>
                <span style={{ fontWeight: 700, color: "#1e293b" }}>Date</span>
                <span style={{ fontWeight: 700 }}>:</span>
                <span style={{ fontWeight: 800 }}>{dateVal}</span>

                <span style={{ fontWeight: 700, color: "#1e293b" }}>#Visit</span>
                <span style={{ fontWeight: 700 }}>:</span>
                <span style={{ fontWeight: 600 }}>{visitVal}</span>
              </div>
            </div>

            <div style={{ height: "1px", background: "#334155", margin: "2px 0 6px" }} />

            {hasVitals && (
              <div
                style={{
                  fontSize: "11.5px",
                  color: "#0f172a",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "4px 16px",
                  padding: "2px 2px 6px",
                }}
              >
                {v.bp && <span><strong>BP</strong> {withUnit(v.bp, "mmHg")}</span>}
                {v.pulse && <span><strong>Pulse</strong> {withUnit(v.pulse, "bpm")}</span>}
                {v.height && <span><strong>Height</strong> {withUnit(v.height, "cm")}</span>}
                {v.weight && <span><strong>Weight</strong> {withUnit(v.weight, "kg")}</span>}
                {bmiVal && <span><strong>BMI</strong> {bmiVal} Kg/m²</span>}
                {lmpVal && <span><strong>LMP</strong> {lmpVal}</span>}
                {eddVal && <span><strong>EDD</strong> {eddVal}</span>}
                {v.temp && <span><strong>Temp</strong> {v.temp}</span>}
                {v.spo2 && <span><strong>SpO2</strong> {v.spo2}</span>}
                {v.respRate && <span><strong>Resp</strong> {v.respRate}</span>}
                {v.painScore && <span><strong>Pain</strong> {v.painScore}</span>}
                {v.bloodSugar && <span><strong>Glucose</strong> {v.bloodSugar}</span>}
              </div>
            )}

            <div style={{ margin: "4px 2px 10px" }}>
              <span
                style={{
                  fontSize: "12.5px",
                  color: "#0f172a",
                  paddingBottom: "2px",
                  display: "inline-block",
                  borderBottom: "1px solid #0f172a",
                }}
              >
                <strong style={{ fontStyle: "italic" }}>Diagnosis:</strong>{" "}
                <strong style={{ textTransform: "uppercase" }}>{opts.diagnosis || "Under Evaluation"}</strong>
              </span>
            </div>
          </>
        );
      })()}

      {/* Recent Lab Parameters if recorded */}
      {(l.fbs || l.ppbs || l.hba1c || l.tchol || l.ldl || l.tgl || l.vitd) ? (
        <div
          className="rx-sheet-labs-box"
          style={{
            fontSize: "11px",
            color: "#0f172a",
            background: "#f8fafc",
            border: "1px solid #cbd5e1",
            padding: "5px 10px",
            borderRadius: "4px",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "12px",
            marginBottom: "8px",
          }}
        >
          <span style={{ fontWeight: 700, color: "#0369a1", display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <span>🔬</span> Recent Lab Parameters:
          </span>
          {l.fbs && <span><strong>FBS:</strong> {l.fbs} <span style={{ fontSize: "10px", color: "#64748b" }}>mg/dL</span></span>}
          {l.ppbs && <span><strong>PPBS:</strong> {l.ppbs} <span style={{ fontSize: "10px", color: "#64748b" }}>mg/dL</span></span>}
          {l.hba1c && <span><strong>HbA1c:</strong> {l.hba1c}<span style={{ fontSize: "10px", color: "#64748b" }}>%</span></span>}
          {l.tchol && <span><strong>T. Chol:</strong> {l.tchol} <span style={{ fontSize: "10px", color: "#64748b" }}>mg/dL</span></span>}
          {l.ldl && <span><strong>LDL:</strong> {l.ldl} <span style={{ fontSize: "10px", color: "#64748b" }}>mg/dL</span></span>}
          {l.tgl && <span><strong>TGL:</strong> {l.tgl} <span style={{ fontSize: "10px", color: "#64748b" }}>mg/dL</span></span>}
          {l.vitd && <span><strong>Vit-D:</strong> {l.vitd} <span style={{ fontSize: "10px", color: "#64748b" }}>ng/mL</span></span>}
        </div>
      ) : null}

      {/* Rx Symbol */}
      <div className="rx-sheet-symbol">℞</div>

      {/* Medicines Box */}
      <div className="rx-sheet-meds-box" style={{ overflowX: "auto", maxWidth: "100%" }}>
        <table className="rx-sheet-table" style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ width: "6%", textAlign: "center", padding: "6px 3px", fontSize: "11px" }}>#</th>
              <th style={{ width: "28%", textAlign: "left", padding: "6px 5px", fontSize: "11px" }}>Medicine</th>
              <th style={{ width: "14%", padding: "6px 4px", fontSize: "11px" }}>Dosage</th>
              <th style={{ width: "18%", padding: "6px 4px", fontSize: "11px" }}>Frequency</th>
              <th style={{ width: "13%", padding: "6px 4px", fontSize: "11px" }}>Duration</th>
              <th style={{ width: "21%", textAlign: "left", padding: "6px 5px", fontSize: "11px" }}>Instructions</th>
            </tr>
          </thead>
          <tbody>
            {validMeds.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: "16px", color: "#94a3b8" }}>
                  No medicines added yet.
                </td>
              </tr>
            ) : (
              validMeds.map((med, idx) => (
                <tr key={med.id || `med-row-${idx}`}>
                  <td style={{ textAlign: "center", fontWeight: 700, padding: "6px 3px", fontSize: "11px" }}>{idx + 1}</td>
                  <td style={{ fontWeight: 700, padding: "6px 5px", fontSize: "11px", wordBreak: "break-word" }}>{med.medicine_name}</td>
                  <td style={{ padding: "6px 4px", fontSize: "11px", wordBreak: "break-word" }}>{med.dosage || ""}</td>
                  <td style={{ padding: "6px 4px", fontSize: "11px", wordBreak: "break-word" }}>{med.frequency || ""}</td>
                  <td style={{ padding: "6px 4px", fontSize: "11px", wordBreak: "break-word" }}>{med.duration || ""}</td>
                  <td style={{ fontStyle: "italic", color: "#475569", padding: "6px 5px", fontSize: "11px", wordBreak: "break-word" }}>{med.instructions || ""}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Lab Investigations */}
      {opts.labTests && (
        <div style={{ margin: "8px 0", fontSize: "11.5px" }}>
          <strong style={{ color: "#102a43" }}>Investigations Advised:</strong>{" "}
          <span style={{ color: "#334e68" }}>{opts.labTests}</span>
        </div>
      )}

      {/* Clinical Advice */}
      {opts.advice && opts.advice.trim() ? (
        <div className="rx-sheet-advice">
          <div className="advice-title">Doctor's Advice & Guidelines:</div>
          <ul className="advice-list">
            {opts.advice.split("\n").filter(Boolean).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Follow-up date */}
      {opts.followUpDate && (
        <div style={{ marginTop: "10px", fontSize: "11.5px", fontWeight: 700, color: "#0369a1" }}>
          Review / Follow-up Visit on: {opts.followUpDate} (or earlier SOS)
        </div>
      )}

      {/* Doctor Details Block */}
      <div className="rx-sheet-signature-block">
        <div className="sig-name">{opts.doctorName}</div>
        <div className="sig-dept">{opts.department}</div>
        <div className="sig-reg">{docBrand?.hospital_title || "HospAI"} HMS</div>
      </div>

      {/* Footer */}
      <div className="rx-sheet-footer">
        This is a computer generated electronic prescription. Valid across {docBrand?.hospital_title || "HospAI"} Pharmacy and Diagnostic Labs.
      </div>
    </div>
  );
}

/** @media print rules for the sheet itself (place inside an @media print block). */
export const PRESCRIPTION_SHEET_PRINT_CSS = `
          .doctor-rx-sheet {
            position: absolute;
            left: 0;
            top: 0;
            width: 100% !important;
            max-width: 100% !important;
            min-height: calc(100vh - 2px) !important;
            box-sizing: border-box !important;
            margin: 0 !important;
            padding: 16px 24px 6px !important;
            box-shadow: none !important;
            border: none !important;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }`;
