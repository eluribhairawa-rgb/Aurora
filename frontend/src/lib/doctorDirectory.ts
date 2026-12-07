import { useEffect, useState } from "react";
import { apiFetch } from "./api";

// Departments and doctors as configured in the Doctor Scheduling module (OP Desk).
// Every page that lets staff pick a department or doctor should read from here,
// so newly added doctors/departments appear everywhere and nothing is hardcoded.

export type DirectoryDoctor = {
  doctor_name: string;
  department: string;
  consultation_fee: number;
  review_fee: number;
  // Days after a consultation during which repeat visits pay the review fee (null = none).
  consultation_validity_days: number | null;
  status: string;
};

type DepartmentRow = { id: number; department_name: string };

export function useDoctorDirectory() {
  const [departments, setDepartments] = useState<string[]>([]);
  const [doctors, setDoctors] = useState<DirectoryDoctor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      apiFetch<{ departments?: DepartmentRow[] }>("/api/registration/departments"),
      apiFetch<{ doctors?: Partial<DirectoryDoctor>[] }>("/api/op/doctors"),
    ])
      .then(([deptData, doctorData]) => {
        if (cancelled) return;
        const activeDoctors: DirectoryDoctor[] = (doctorData.doctors || [])
          // Same rule as the Doctor Scheduling page's own doctor list.
          .filter((d) => d.doctor_name && d.status !== "inactive" && d.status !== "leave")
          .map((d) => ({
            doctor_name: d.doctor_name as string,
            department: (d.department || "").trim(),
            consultation_fee: Number(d.consultation_fee) || 0,
            review_fee: Number(d.review_fee) || 0,
            consultation_validity_days: Number(d.consultation_validity_days) || null,
            status: d.status || "available",
          }))
          .sort((a, b) => a.doctor_name.localeCompare(b.doctor_name));
        const names = (deptData.departments || []).map((d) => (d.department_name || "").trim()).filter(Boolean);
        // A doctor scheduled under a department not (yet) in the master list must still be selectable.
        activeDoctors.forEach((d) => {
          if (d.department && !names.some((n) => n.toLowerCase() === d.department.toLowerCase())) names.push(d.department);
        });
        setDepartments(names.sort((a, b) => a.localeCompare(b)));
        setDoctors(activeDoctors);
      })
      .catch(() => { if (!cancelled) setError(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  return { departments, doctors, loading, error };
}

export function doctorsInDepartment(doctors: DirectoryDoctor[], department: string): DirectoryDoctor[] {
  const dept = department.trim().toLowerCase();
  return dept ? doctors.filter((d) => d.department.toLowerCase() === dept) : [];
}

export function isDoctorUnavailable(doc?: Pick<DirectoryDoctor, "status"> | null): boolean {
  if (!doc) return false;
  const s = String(doc.status || "available").trim().toLowerCase();
  return ["full", "leave", "inactive", "unavailable"].includes(s);
}

// The fee the server will charge for a booking (GET /api/op/fee-preview, same rule as
// POST /api/appointments). With a doctor validity the server picks consultation vs review.
export type FeeQuote = {
  fee: number;
  fee_kind: "consultation" | "review" | "free_followup" | "emergency";
  validity_days: number | null;
  last_consultation_date: string | null;
  valid_until: string | null;
  // The consultation's one review visit has already been taken (inside the validity).
  review_used?: boolean;
};

export function useFeeQuote(doctorName?: string | null, patientId?: string | null, appointmentDate?: string | null) {
  const [quote, setQuote] = useState<FeeQuote | null>(null);
  useEffect(() => {
    const doctor = (doctorName || "").trim();
    if (!doctor) { setQuote(null); return; }
    let cancelled = false;
    const params = new URLSearchParams({ doctor_name: doctor });
    if (patientId) params.set("patient_id", patientId);
    if (appointmentDate) params.set("appointment_date", appointmentDate);
    apiFetch<FeeQuote>(`/api/op/fee-preview?${params.toString()}`)
      .then((q) => { if (!cancelled) setQuote(q && q.fee != null ? q : null); })
      .catch(() => { if (!cancelled) setQuote(null); });
    return () => { cancelled = true; };
  }, [doctorName, patientId, appointmentDate]);
  return quote;
}

const shortDate = (iso?: string | null) => {
  if (!iso) return "";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

/** One line for the booking screen explaining why this fee applies, or "" without a validity. */
export function describeFeeQuote(quote: FeeQuote | null): string {
  if (!quote?.validity_days) return "";
  const days = `${quote.validity_days}-day validity`;
  if (quote.fee_kind === "review") {
    return `Review fee: within the ${days} of the consultation on ${shortDate(quote.last_consultation_date)} (valid till ${shortDate(quote.valid_until)}). One review visit per consultation.`;
  }
  if (quote.review_used) {
    return `Consultation fee: the review visit for the consultation on ${shortDate(quote.last_consultation_date)} has already been used.`;
  }
  if (quote.last_consultation_date) {
    return `Consultation fee: the ${days} from ${shortDate(quote.last_consultation_date)} ended on ${shortDate(quote.valid_until)}.`;
  }
  return `Consultation fee: first visit to this doctor. One review visit within the next ${quote.validity_days} days is charged the review fee.`;
}
