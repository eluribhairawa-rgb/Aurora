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
  vitals?: { bp?: string; pulse?: string; temp?: string; weight?: string; spo2?: string; respRate?: string; height?: string; painScore?: string; bloodSugar?: string };
  labs?: { fbs?: string; ppbs?: string; hba1c?: string; tchol?: string; ldl?: string; tgl?: string; vitd?: string };
  medicines: Array<{ id?: string; medicine_name: string; dosage?: string; frequency?: string; duration?: string; instructions?: string }>;
  labTests?: string;
  advice?: string;
  followUpDate?: string;
  extraClass?: string;
  sheetRef?: React.RefObject<HTMLDivElement | null>;
};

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
          const tLen = titleText.length;
          const rxFontSize = tLen > 45 ? "15px" : tLen > 32 ? "18px" : tLen > 22 ? "21px" : "24px";
          const hasLogo = !!docBrand?.logo?.data_uri;
          const align = docBrand?.logo_alignment || "left";
          const titleAlign = titleText ? (docBrand?.title_alignment || "center") : (hasLogo ? "left" : "center");
          const titleFlexAlign = titleAlign === "left" ? "flex-start" : titleAlign === "right" ? "flex-end" : "center";
          const previewFontSize = hasLogo && align !== "center"
            ? (tLen > 45 ? "11px" : tLen > 32 ? "12.5px" : tLen > 22 ? "14px" : "16px")
            : rxFontSize;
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
              <div className="rx-sheet-brand-name" style={{ fontSize: previewFontSize, fontWeight: 800, color: "#000", overflowWrap: "break-word", whiteSpace: "pre-line", maxWidth: "100%", lineHeight: 1.25 }}>
                {titleText ? titleText : <>Hosp<span className="brand-red">AI</span></>}
              </div>
              {!titleText && <div className="rx-sheet-brand-sub">MULTISPECIALITY HOSPITAL & RESEARCH CENTRE</div>}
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

      {/* Patient & Doctor Meta Grid */}
      <div className="rx-sheet-meta-grid">
        <div className="meta-item">
          <span className="meta-lbl">Patient Name</span>
          <span className="meta-sep">:</span>
          <span className="meta-val" style={{ fontWeight: 800, color: "#102a43" }}>
            {opts.patientName || "—"}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">Date & Time</span>
          <span className="meta-sep">:</span>
          <span className="meta-val">{opts.dateTimeText}</span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">UHID</span>
          <span className="meta-sep">:</span>
          <span className="meta-val" style={{ fontWeight: 700 }}>
            {opts.patientUhid || "—"}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">Token / Queue</span>
          <span className="meta-sep">:</span>
          <span className="meta-val">{opts.tokenText}</span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">Age / Gender</span>
          <span className="meta-sep">:</span>
          <span className="meta-val">{opts.ageGenderText}</span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">Doctor</span>
          <span className="meta-sep">:</span>
          <span className="meta-val" style={{ fontWeight: 700, color: "#0369a1" }}>
            {opts.doctorName || "—"}
          </span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">Department</span>
          <span className="meta-sep">:</span>
          <span className="meta-val">{opts.department || "—"}</span>
        </div>
        <div className="meta-item">
          <span className="meta-lbl">Diagnosis</span>
          <span className="meta-sep">:</span>
          <span className="meta-val" style={{ fontWeight: 700 }}>
            {opts.diagnosis || "Under Evaluation"}
          </span>
        </div>
      </div>

      <div style={{ height: "1px", background: "#e2e8f0", margin: "6px 0 10px" }}></div>

      {/* Vitals summary if recorded */}
      {(v.bp || v.pulse || v.temp || v.weight || v.spo2 || v.respRate || v.height || v.painScore || v.bloodSugar) ? (
        <div
          style={{
            fontSize: "11px",
            color: "#475569",
            background: "#f8fafc",
            padding: "4px 8px",
            borderRadius: "4px",
            display: "flex",
            flexWrap: "wrap",
            gap: "6px 16px",
            marginBottom: "8px",
          }}
        >
          {v.bp && <span><strong>BP:</strong> {v.bp}</span>}
          {v.pulse && <span><strong>Pulse:</strong> {v.pulse}</span>}
          {v.temp && <span><strong>Temp:</strong> {v.temp}</span>}
          {v.spo2 && <span><strong>SpO2:</strong> {v.spo2}</span>}
          {v.respRate && <span><strong>Resp:</strong> {v.respRate}</span>}
          {v.height && <span><strong>Ht:</strong> {v.height}</span>}
          {v.weight && <span><strong>Wt:</strong> {v.weight}</span>}
          {v.painScore && <span><strong>Pain:</strong> {v.painScore}</span>}
          {v.bloodSugar && <span><strong>Glucose:</strong> {v.bloodSugar}</span>}
        </div>
      ) : null}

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
      <div className="rx-sheet-meds-box">
        <table className="rx-sheet-table">
          <thead>
            <tr>
              <th style={{ width: "30px", textAlign: "center" }}>#</th>
              <th style={{ textAlign: "left" }}>Medicine / Formulation</th>
              <th style={{ width: "85px" }}>Dosage</th>
              <th style={{ width: "110px" }}>Frequency</th>
              <th style={{ width: "80px" }}>Duration</th>
              <th style={{ textAlign: "left" }}>Instructions</th>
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
                  <td style={{ textAlign: "center", fontWeight: 700 }}>{idx + 1}</td>
                  <td style={{ fontWeight: 700 }}>{med.medicine_name}</td>
                  <td>{med.dosage || ""}</td>
                  <td>{med.frequency || ""}</td>
                  <td>{med.duration || ""}</td>
                  <td style={{ fontStyle: "italic", color: "#475569" }}>{med.instructions || ""}</td>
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
