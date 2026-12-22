import { formatPhone, normalizeSearchQuery, splitStoredPhone } from "../lib/phone";
import PhoneInput from "../components/PhoneInput";
import { useEffect, useState } from "react";
import type { Dispatch, FormEvent, SetStateAction } from "react";
import { FiChevronRight, FiEye, FiEyeOff, FiSearch, FiUsers } from "react-icons/fi";
import StatCard from "../components/StatCard";
import { Badge, Button, Checkbox, ConfirmDialog, Input, Label, Select, Table, TableCell, TableHead, TableRow, Tabs, TabsContent, TabsTrigger, Textarea } from "../components/ui";
import { ALL_ASSIGNABLE_SUBMODULE_IDS, DEFAULT_MODULE_ACCESS, EMPTY_SIGNUP_FORM, MODULE_ACCESS_ITEMS, NAV_ITEMS, USER_TYPE_LABELS, USER_TYPE_OPTIONS } from "../lib/constants";
import { apiFetch, reportError } from "../lib/api";
import { formatDate } from "../lib/format";
import { JOB_TITLE_GROUPS, JOB_TITLES } from "../lib/jobRoles";
import { useDoctorDirectory } from "../lib/doctorDirectory";
import type { Employee, ModuleId, Notice, SignupForm } from "../types";

type Props = {
  setNotice: Dispatch<SetStateAction<Notice | null>>;
  canWriteEmployees: boolean;
  isSuperAdmin?: boolean;
};

function getInitials(name?: string) {
  const parts = (name || "?").trim().split(/\s+/);
  return (parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] || "?").slice(0, 2)).toUpperCase();
}

type EditForm = {
  full_name: string;
  email: string;
  phone: string;
  department: string;
  address: string;
  emergency_contact: string;
  status: string;
  job_role: string;
  doctor_name: string;
  user_type: SignupForm["user_type"];
  module_access: ModuleId[];
  username: string;
  new_password: string;
};


const GROUP_LABEL_MAP: Record<string, string> = {
  overview: "Overview Module",
  "patient-reach-ai": "Patient Reach AI",
  "op-management": "OP Management Module",
  emergency: "Emergency / Casualty",
  inpatient: "Inpatient (IPD) Module",
  pharmacy: "Pharmacy Module",
  "lab-diagnostics": "Lab & Diagnostics",
  billing: "Billing & Accounts Department",
  admin: "Administration",
};

const MODULE_GROUP_ORDER = [
  "overview",
  "op-management",
  "emergency",
  "inpatient",
  "lab-diagnostics",
  "pharmacy",
  "billing",
  "patient-reach-ai",
  "admin",
];

type ModuleAccessPanelProps = {
  selectedModules: ModuleId[];
  onChange: (modules: ModuleId[]) => void;
};

function ModuleAccessPanel({ selectedModules, onChange }: ModuleAccessPanelProps) {
  const selected = new Set(selectedModules || []);

  const isItemChecked = (item: (typeof MODULE_ACCESS_ITEMS)[number]) =>
    selected.has(item.id) || (!!item.parentModule && selected.has(item.parentModule));

  const groups = MODULE_GROUP_ORDER.map((groupKey) => ({
    key: groupKey,
    title: GROUP_LABEL_MAP[groupKey] || groupKey,
    items: MODULE_ACCESS_ITEMS.filter((item) => item.group === groupKey),
  })).filter((group) => group.items.length > 0);

  const toggle = (item: (typeof MODULE_ACCESS_ITEMS)[number]) => {
    const next = new Set(selected);
    const currentlyChecked = isItemChecked(item);
    if (currentlyChecked) {
      next.delete(item.id);
      // If access was granted via a legacy parent module ID, expand it into its remaining siblings
      // so unchecking this sub-module only removes this sub-module.
      if (item.parentModule && next.has(item.parentModule)) {
        next.delete(item.parentModule);
        for (const sib of MODULE_ACCESS_ITEMS) {
          if (sib.parentModule === item.parentModule && sib.id !== item.id) {
            next.add(sib.id);
          }
        }
      }
    } else {
      next.add(item.id);
    }
    onChange(Array.from(next));
  };

  const allSelected = MODULE_ACCESS_ITEMS.length > 0 && MODULE_ACCESS_ITEMS.every((item) => isItemChecked(item));

  return (
    <section className="employee-module-access span-3" aria-labelledby="employee-module-access-title">
      <div className="employee-module-access-header">
        <div>
          <h5 id="employee-module-access-title">Module Access</h5>
          <p className="muted">Select the modules and sub-modules this employee can access.</p>
        </div>
        <div className="employee-module-access-actions" aria-label="Module permission actions">
          <label htmlFor="employee-module-select-all" className="employee-module-option" style={{ cursor: "pointer", fontWeight: 700, padding: "4px 10px" }}>
            <Checkbox
              id="employee-module-select-all"
              checked={allSelected}
              onChange={() => onChange(allSelected ? [] : [...ALL_ASSIGNABLE_SUBMODULE_IDS])}
            />
            <span>Select All</span>
          </label>
        </div>
      </div>

      <div className="employee-module-groups">
        {groups.map((group) => (
          <section key={group.key} className="employee-module-group" aria-label={group.title}>
            <h6>{group.title}</h6>
            <div className="employee-module-grid">
              {group.items.map((item) => {
                const checkboxId = `employee-module-${item.id}`;
                return (
                  <label key={item.id} htmlFor={checkboxId} className="employee-module-option">
                    <Checkbox
                      id={checkboxId}
                      checked={isItemChecked(item)}
                      onChange={() => toggle(item)}
                    />
                    <span>{item.label}</span>
                  </label>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </section>
  );
}

/** Staff phones are kept in the form as "+971 501234567" and split into number + country code when saved. */
function StaffPhoneInput({ value, onChange, required }: { value: string; onChange: (val: string) => void; required?: boolean }) {
  const parts = splitStoredPhone(value);
  return (
    <PhoneInput
      required={required}
      countryCode={parts.countryCode}
      value={parts.value}
      onChange={({ countryCode, value: digits }) => onChange(`${countryCode} ${digits}`)}
    />
  );
}

/** Form strings -> the API's phone / phone_country_code and emergency_contact / emergency_contact_country_code. */
function staffPhoneFields(phone?: string, emergency?: string) {
  const p = splitStoredPhone(phone);
  const e = splitStoredPhone(emergency);
  return {
    phone: p.value, phone_country_code: p.value ? p.countryCode : null,
    emergency_contact: e.value, emergency_contact_country_code: e.value ? e.countryCode : null,
  };
}

type DoctorOption = { doctor_name: string; department?: string };

/** Grouped job titles; a legacy free-text title already saved on an employee stays selectable. */
function JobTitleOptions({ current }: { current?: string }) {
  const legacy = (current || "").trim();
  return (
    <>
      {legacy && !JOB_TITLES.includes(legacy) && <option value={legacy}>{legacy}</option>}
      {JOB_TITLE_GROUPS.map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.titles.map((title) => <option key={title} value={title}>{title}</option>)}
        </optgroup>
      ))}
    </>
  );
}

// Clinical departments come from Doctor Scheduling; these cover staff outside the clinical departments.
const SUPPORT_DEPARTMENTS = ["Administration", "Billing & Accounts", "Front Desk / Reception", "Housekeeping", "HR", "IT", "Laboratory", "Nursing", "Pharmacy", "Radiology"];
const OTHER_DEPARTMENT = "__other__";

/** Department picker listing the hospital's departments (Doctor Scheduling) plus support departments; "Other" allows free text. */
function DepartmentField({ value, onChange, options }: { value: string; onChange: (val: string) => void; options: string[] }) {
  const known = options.some((o) => o.toLowerCase() === value.trim().toLowerCase());
  const [other, setOther] = useState(false);
  const showOther = other || (!!value.trim() && !known);
  return (
    <Label>
      Department
      <Select
        value={showOther ? OTHER_DEPARTMENT : (options.find((o) => o.toLowerCase() === value.trim().toLowerCase()) || "")}
        onChange={(e) => {
          if (e.target.value === OTHER_DEPARTMENT) { setOther(true); onChange(known ? "" : value); }
          else { setOther(false); onChange(e.target.value); }
        }}
      >
        <option value="">Select department</option>
        <optgroup label="Clinical departments (Doctor Scheduling)">
          {options.filter((o) => !SUPPORT_DEPARTMENTS.includes(o)).map((o) => <option key={o} value={o}>{o}</option>)}
        </optgroup>
        <optgroup label="Support departments">
          {SUPPORT_DEPARTMENTS.map((o) => <option key={o} value={o}>{o}</option>)}
        </optgroup>
        <option value={OTHER_DEPARTMENT}>Other (type a department)</option>
      </Select>
      {showOther && <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Type the department name" style={{ marginTop: 6 }} />}
    </Label>
  );
}

const isDoctorRole = (jobRole?: string) => (jobRole || "").trim().toLowerCase() === "doctor";

function DoctorNameField({ id, value, doctors, onChange }: { id: string; value: string; doctors: DoctorOption[]; onChange: (val: string) => void }) {
  const listId = `${id}-options`;
  return (
    <Label>
      Doctor Name
      <Input
        list={listId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={doctors.length ? "Start typing to pick a doctor" : "No doctors set up in OP schedules yet"}
        required
      />
      <datalist id={listId}>
        {doctors.map((d) => (
          <option key={d.doctor_name} value={d.doctor_name}>{d.department || ""}</option>
        ))}
      </datalist>
      <span className="muted" style={{ fontSize: "0.75rem" }}>This login will only see this doctor's patients.</span>
    </Label>
  );
}

/** Password input with an eye button that shows / hides what is typed. */
function PasswordInput({ value, onChange, placeholder, autoComplete, required }: { value: string; onChange: (v: string) => void; placeholder?: string; autoComplete?: string; required?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <Input
        type={visible ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        onChange={(e) => onChange(e.target.value)}
        style={{ paddingRight: 42 }}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? "Hide password" : "Show password"}
        title={visible ? "Hide password" : "Show password"}
        style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "#475569", display: "flex", padding: 4 }}
      >
        {visible ? <FiEyeOff size={18} /> : <FiEye size={18} />}
      </button>
    </div>
  );
}

/** Super Admin only: reveals the employee's current password on demand (never loaded with the list). */
function PasswordReveal({ employeeId, setNotice }: { employeeId: string; setNotice: Dispatch<SetStateAction<Notice | null>> }) {
  const [value, setValue] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [loading, setLoading] = useState(false);
  const toggle = async () => {
    if (shown) {
      setShown(false);
      setValue(null);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ password: string | null }>(`/api/employees/${employeeId}/password`);
      setValue(res.password || "");
      setShown(true);
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number });
    } finally {
      setLoading(false);
    }
  };
  // Old accounts only have a one-way hash, so the only way to "see" a password is to set a new one now.
  const resetAndShow = async () => {
    if (!window.confirm("The old password cannot be read back. Set a new password for this employee and show it? They will be signed out and must log in with the new one.")) return;
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#$%";
    const buf = new Uint32Array(12);
    crypto.getRandomValues(buf);
    const pw = Array.from(buf, (n) => chars[n % chars.length]).join("");
    setLoading(true);
    try {
      await apiFetch(`/api/employees/${employeeId}`, { method: "PUT", body: JSON.stringify({ new_password: pw }) });
      setValue(pw);
      setShown(true);
      setNotice({ type: "success", message: "New password set. Share it with the employee — they have been signed out." });
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number });
    } finally {
      setLoading(false);
    }
  };
  return (
    <p>
      Password:{" "}
      {shown ? (value ? <strong style={{ fontFamily: "monospace" }}>{value}</strong> : <em>Not stored (older account)</em>) : "••••••••"}{" "}
      <button type="button" onClick={() => void toggle()} disabled={loading} style={{ marginLeft: 6, padding: "1px 10px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer", fontSize: 12 }}>
        {loading ? "..." : shown ? "Hide" : "Show"}
      </button>
      {shown && !value && (
        <button type="button" onClick={() => void resetAndShow()} disabled={loading} style={{ marginLeft: 6, padding: "1px 10px", borderRadius: 6, border: "1px solid #1B3B5A", background: "#1B3B5A", color: "#fff", cursor: "pointer", fontSize: 12 }}>
          Reset &amp; show new password
        </button>
      )}
    </p>
  );
}

export default function EmployeesPage({ setNotice, canWriteEmployees, isSuperAdmin = false }: Props) {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [stats, setStats] = useState({ total: 0, active: 0, inactive: 0 });
  const [query, setQuery] = useState("");
  const [form, setForm] = useState<SignupForm>(EMPTY_SIGNUP_FORM);
  const [tab, setTab] = useState("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Partial<EditForm>>({});
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState(false);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const { departments: scheduledDepartments } = useDoctorDirectory();
  const departmentOptions = Array.from(new Set([...scheduledDepartments, ...SUPPORT_DEPARTMENTS])).sort((a, b) => a.localeCompare(b));

  const loadEmployees = async (search?: string) => {
    const path = search ? `/api/employees/search?q=${encodeURIComponent(search)}` : "/api/employees";
    const data = await apiFetch<{ employees?: Employee[] }>(path);
    setEmployees(data.employees || []);
  };

  const loadStats = async () => {
    const data = await apiFetch<{ total: number; active: number; inactive: number }>("/api/employees/stats");
    setStats(data);
  };

  useEffect(() => {
    void loadEmployees();
    void loadStats();
    apiFetch<{ doctors?: DoctorOption[] }>("/api/op/doctors")
      .then((data) => setDoctors(data.doctors || []))
      .catch(() => setDoctors([]));
  }, []);

  // Picking a doctor fills Full Name if it is still empty.
  const pickDoctorForAdd = (name: string) =>
    setForm((p) => ({
      ...p, doctor_name: name,
      full_name: p.full_name || (doctors.some((d) => d.doctor_name === name) ? name : p.full_name),
      department: p.department || doctors.find((d) => d.doctor_name === name)?.department || "",
    }));

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canWriteEmployees) {
      setNotice({ type: "warning", message: "You do not have permission to add employees." });
      return;
    }
    try {
      const payload = { ...form, ...staffPhoneFields(form.phone, form.emergency_contact), doctor_name: isDoctorRole(form.job_role) ? form.doctor_name.trim() : "" };
      const res = await apiFetch<{ success: boolean; message: string }>("/api/employees", { method: "POST", body: JSON.stringify(payload) });
      if (res.success) {
        setNotice({ type: "success", message: res.message });
        setForm(EMPTY_SIGNUP_FORM);
        void loadEmployees();
        void loadStats();
        setTab("list");
      } else {
        setNotice({ type: "error", message: res.message });
      }
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number });
    }
  };

  const toggleStatus = async (employee: Employee) => {
    if (!canWriteEmployees) {
      setNotice({ type: "warning", message: "You do not have permission to update employee status." });
      return;
    }
    const path = employee.status === "active" ? "deactivate" : "activate";
    try {
      await apiFetch(`/api/employees/${employee.employee_id}/${path}`, { method: "POST" });
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number }, "Unable to change the employee status.");
      return;
    }
    void loadEmployees(query);
    void loadStats();
  };

  const handleDelete = async (employee: Employee) => {
    if (!canWriteEmployees) {
      setNotice({ type: "warning", message: "You do not have permission to delete employees." });
      return;
    }
    await apiFetch(`/api/employees/${employee.employee_id}`, { method: "DELETE" });
    void loadEmployees(query);
    void loadStats();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeletingEmployee(true);
    try {
      await handleDelete(deleteTarget);
      setNotice({ type: "success", message: `${deleteTarget.full_name || deleteTarget.username} (${deleteTarget.employee_id}) was deleted.` });
      setDeleteTarget(null);
    } catch (error) {
      // e.g. a doctor with payout statements cannot be deleted: show the reason instead of failing silently.
      setDeleteTarget(null);
      reportError(setNotice, error as { message?: string; status?: number }, "Unable to delete the employee.");
    } finally {
      setDeletingEmployee(false);
    }
  };

  const startEdit = (employee: Employee) => {
    if (!canWriteEmployees) {
      setNotice({ type: "warning", message: "You do not have permission to edit employees." });
      return;
    }
    setEditingId(employee.employee_id);
    setEditForm({
      full_name: employee.full_name || "",
      email: employee.email || "",
      phone: formatPhone(employee.phone_country_code, employee.phone) || employee.phone || "",
      department: employee.department || "",
      address: employee.address || "",
      emergency_contact: formatPhone(employee.emergency_contact_country_code, employee.emergency_contact) || employee.emergency_contact || "",
      status: employee.status || "active",
      job_role: employee.job_role || "",
      doctor_name: employee.doctor_name || "",
      user_type: employee.user_type || "normal",
      module_access: employee.module_access && employee.module_access.length > 0 ? employee.module_access : DEFAULT_MODULE_ACCESS,
      username: employee.username || "",
      new_password: "",
    });
  };

  const [showNewPassword, setShowNewPassword] = useState(false);

  const generatePassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#$%";
    const buf = new Uint32Array(12);
    crypto.getRandomValues(buf);
    const pw = Array.from(buf, (n) => chars[n % chars.length]).join("");
    setEditForm((p) => ({ ...p, new_password: pw }));
    setShowNewPassword(true);
  };

  const handleEditSave = async (employeeId: string) => {
    if (!canWriteEmployees) {
      setNotice({ type: "warning", message: "You do not have permission to edit employees." });
      return;
    }
    try {
      const emp = employees.find((e) => e.employee_id === employeeId);
      const credsEditable = isSuperAdmin && !emp?.is_primary_admin;
      const { username: editedUsername, new_password: editedPassword, ...restForm } = editForm;
      if (credsEditable && editedPassword && editedPassword.length < 8) {
        setNotice({ type: "warning", message: "New password must be at least 8 characters long." });
        return;
      }
      const credentials = credsEditable
        ? {
            ...(editedUsername && editedUsername.trim() !== emp?.username ? { username: editedUsername.trim() } : {}),
            ...(editedPassword ? { new_password: editedPassword } : {}),
          }
        : {};
      const payload = { ...restForm, ...credentials, ...staffPhoneFields(editForm.phone, editForm.emergency_contact), doctor_name: isDoctorRole(editForm.job_role) ? (editForm.doctor_name || "").trim() : "" };
      await apiFetch(`/api/employees/${employeeId}`, { method: "PUT", body: JSON.stringify(payload) });
      setNotice({ type: "success", message: "Employee updated successfully." });
      setEditingId(null);
      void loadEmployees(query);
      void loadStats();
    } catch (error) {
      reportError(setNotice, error as { message?: string; status?: number });
    }
  };

  const deptCounts = employees.reduce<Record<string, number>>((acc, emp) => {
    const key = emp.department || "Unassigned";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  const statusCounts = employees.reduce<Record<string, number>>((acc, emp) => {
    const key = emp.status || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

  return (
    <section className="panel emp-page">
      <div className="emp-header">
        <div className="emp-title-wrap">
          <span className="emp-title-icon"><FiUsers size={18} /></span>
          <h3>Employee Management</h3>
        </div>

        <Tabs>
          <TabsTrigger active={tab === "list"} onClick={() => setTab("list")}>All Employees</TabsTrigger>
          <TabsTrigger
            active={tab === "add"}
            onClick={() => setTab("add")}
            disabled={!canWriteEmployees}
            title={!canWriteEmployees ? "No permission to add employees." : ""}
          >
            Add New Employee
          </TabsTrigger>
          <TabsTrigger active={tab === "stats"} onClick={() => setTab("stats")}>Statistics</TabsTrigger>
        </Tabs>
      </div>

      <TabsContent>
        {tab === "list" && (
          <>
            <div className="search-bar emp-search-bar">
              <div className="emp-search-input-wrap">
                <FiSearch className="emp-search-icon" size={16} />
                <Input value={query} onChange={(e) => setQuery(normalizeSearchQuery(e.target.value, "+91"))} placeholder="Search by name, email, phone, or ID" />
              </div>
              <Button variant="primary" onClick={() => void loadEmployees(query)}>Search</Button>
              <Button variant="secondary" onClick={() => void loadEmployees("")}>Clear</Button>
            </div>

            <div className="employee-list">
              {employees.length === 0 && <p className="muted">No employees found.</p>}
              {employees.map((emp) => (
                <details key={emp.employee_id} className="doc-item emp-row">
                  <summary className="emp-row-summary">
                    <span className="emp-row-left">
                      <span className="emp-avatar">{getInitials(emp.full_name || emp.username)}</span>
                      <span className="emp-name">{emp.full_name || emp.username}</span>
                      <span className={`emp-status-pill ${emp.status === "active" ? "is-active" : "is-inactive"}`}>
                        <span className="emp-status-dot" />
                        {emp.status === "active" ? "Active" : emp.status || "Inactive"}
                      </span>
                    </span>
                    <span className="emp-row-right">
                      <span className="emp-id-mono">{emp.employee_id}</span>
                      <FiChevronRight className="emp-chevron" size={16} />
                    </span>
                  </summary>
                  <div className="detail-grid emp-detail-grid">
                    <div>
                      <h4>Personal Information</h4>
                      <p>Username: {emp.username}</p>
                      {isSuperAdmin && !emp.is_primary_admin && <PasswordReveal key={emp.employee_id} employeeId={emp.employee_id} setNotice={setNotice} />}
                      <p>Full Name: {emp.full_name || "-"}</p>
                      <p>Email: {emp.email || "-"}</p>
                      <p>Phone: {formatPhone(emp.phone_country_code, emp.phone) || emp.phone || "-"}</p>
                      <p>Address: {emp.address || "-"}</p>
                    </div>
                    <div>
                      <h4>Employment Information</h4>
                      <p>Employee ID: {emp.employee_id}</p>
                      <p>User Type: {USER_TYPE_LABELS[emp.user_type || ""] || USER_TYPE_LABELS.normal}</p>
                      <p>Modules: {(emp.module_access || DEFAULT_MODULE_ACCESS).map(mId => NAV_ITEMS.find(n => n.id === mId || n.module === mId)?.label || mId).join(", ") || "None"}</p>
                      <p>Job Title: {emp.job_role || "-"}</p>
                      {isDoctorRole(emp.job_role) && <p>Linked Doctor: {emp.doctor_name || "Not linked"}</p>}
                      <p>Department: {emp.department || "-"}</p>
                      <p>Status: <Badge variant={emp.status === "active" ? "default" : "destructive"}>{emp.status || "-"}</Badge></p>
                      <p>Date Joined: {formatDate(emp.date_joined)}</p>
                      <p>Emergency Contact: {formatPhone(emp.emergency_contact_country_code, emp.emergency_contact) || emp.emergency_contact || "-"}</p>
                    </div>
                  </div>

                  {editingId !== emp.employee_id ? (
                    null
                  ) : (
                    <div className="panel">
                      <h4>Edit Employee Details</h4>
                      <form className="grid-form employee-grid-form" onSubmit={(e) => e.preventDefault()}>
                        {isSuperAdmin && !emp.is_primary_admin && (
                          <>
                            <Label>
                              Username<Input value={editForm.username || ""} autoComplete="off" onChange={(e) => setEditForm((p) => ({ ...p, username: e.target.value }))} />
                              <PasswordReveal key={`edit-${emp.employee_id}`} employeeId={emp.employee_id} setNotice={setNotice} />
                            </Label>
                            <Label>
                              New Password
                              <div style={{ display: "flex", gap: 6 }}>
                                <Input
                                  type={showNewPassword ? "text" : "password"}
                                  value={editForm.new_password || ""}
                                  autoComplete="new-password"
                                  placeholder="Leave blank to keep current"
                                  onChange={(e) => setEditForm((p) => ({ ...p, new_password: e.target.value }))}
                                />
                                <Button type="button" variant="secondary" aria-label={showNewPassword ? "Hide password" : "Show password"} title={showNewPassword ? "Hide password" : "Show password"} onClick={() => setShowNewPassword((v) => !v)}>{showNewPassword ? <FiEyeOff size={18} /> : <FiEye size={18} />}</Button>
                                <Button type="button" variant="secondary" onClick={generatePassword}>Generate</Button>
                              </div>
                              <span className="muted" style={{ fontSize: 11 }}>Older accounts become viewable after the employee next logs in, or immediately if you set a new password (Generate) and share it.</span>
                            </Label>
                          </>
                        )}
                        <Label>Full Name<Input value={editForm.full_name || ""} onChange={(e) => setEditForm((p) => ({ ...p, full_name: e.target.value }))} /></Label>
                        <Label>Email<Input type="email" value={editForm.email || ""} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} /></Label>
                        <Label>
                          Phone
                          <div>
                            <StaffPhoneInput 
                              value={editForm.phone || ""} 
                              onChange={(val) => setEditForm((p) => ({ ...p, phone: val }))} 
                            />
                          </div>
                        </Label>
                        <Label>
                          User Type
                          <Select value={editForm.user_type || "normal"} onChange={(e) => setEditForm((p) => ({ ...p, user_type: e.target.value as SignupForm["user_type"] }))}>
                            {USER_TYPE_OPTIONS.map((role) => (
                              <option key={role.value} value={role.value}>{role.label}</option>
                            ))}
                          </Select>
                        </Label>
                        <Label>
                          Job Title
                          <Select value={editForm.job_role || ""} onChange={(e) => setEditForm((p) => ({ ...p, job_role: e.target.value }))}>
                            <option value="">Select a role</option>
                            <JobTitleOptions current={editForm.job_role} />
                          </Select>
                        </Label>
                        <DepartmentField value={editForm.department || ""} options={departmentOptions} onChange={(val) => setEditForm((p) => ({ ...p, department: val }))} />
                        {isDoctorRole(editForm.job_role) && (
                          <DoctorNameField
                            id={`edit-doctor-${emp.employee_id}`}
                            value={editForm.doctor_name || ""}
                            doctors={doctors}
                            onChange={(val) => setEditForm((p) => ({ ...p, doctor_name: val }))}
                          />
                        )}
                        <Label>
                          Status
                          <Select value={editForm.status || "active"} onChange={(e) => setEditForm((p) => ({ ...p, status: e.target.value }))}>
                            <option value="active">active</option>
                            <option value="inactive">inactive</option>
                          </Select>
                        </Label>
                        {(editForm.user_type || "normal") !== "admin" && (
                          <ModuleAccessPanel
                            selectedModules={editForm.module_access || []}
                            onChange={(modules) => setEditForm((p) => ({ ...p, module_access: modules }))}
                          />
                        )}
                        {isSuperAdmin && (editForm.user_type || "normal") === "normal" && (
                          <div className="span-3" style={{ padding: "12px 14px", background: "#f0fdfa", border: "1px solid #99f6e4", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                            <div>
                              <div style={{ fontSize: "13px", fontWeight: 700, color: "#0f766e" }}>Bill Editing Access (Super Admin Grant)</div>
                              <div style={{ fontSize: "12px", color: "#475569" }}>Allows this user to edit Lab, Service, Pharmacy OP &amp; IP bills. Not available for regular Admin accounts.</div>
                            </div>
                            <label style={{ display: "inline-flex", flexDirection: "row", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 700, color: "#0f172a", cursor: "pointer", whiteSpace: "nowrap" }}>
                              <Checkbox
                                checked={(editForm.module_access || []).includes("bill-edit")}
                                onChange={() => {
                                  setEditForm((p) => {
                                    const cur = p.module_access || [];
                                    const has = cur.includes("bill-edit");
                                    return {
                                      ...p,
                                      module_access: has ? cur.filter((m) => m !== "bill-edit") : [...cur, "bill-edit"],
                                    };
                                  });
                                }}
                              />
                              Allow Edit Bills
                            </label>
                          </div>
                        )}
                        <Label className="span-3">Address<Textarea rows={2} value={editForm.address || ""} onChange={(e) => setEditForm((p) => ({ ...p, address: e.target.value }))} /></Label>
                        <Label className="span-3">
                          Emergency Contact
                          <div>
                            <StaffPhoneInput 
                              value={editForm.emergency_contact || ""} 
                              onChange={(val) => setEditForm((p) => ({ ...p, emergency_contact: val }))} 
                            />
                          </div>
                        </Label>
                        <div className="form-actions span-3">
                          <Button variant="primary" type="button" onClick={() => void handleEditSave(emp.employee_id)} disabled={!canWriteEmployees}>
                            Save Changes
                          </Button>
                          <Button variant="secondary" type="button" onClick={() => setEditingId(null)}>Cancel</Button>
                        </div>
                      </form>
                    </div>
                  )}

                  <div className="form-actions">
                    {editingId !== emp.employee_id && (
                      <Button variant="secondary" onClick={() => startEdit(emp)}>Edit</Button>
                    )}
                    <Button variant="secondary" onClick={() => void toggleStatus(emp)} disabled={!canWriteEmployees || (emp.user_type === "super_admin" && emp.status === "active")}
                      title={emp.user_type === "super_admin" && emp.status === "active" ? "Super Admin accounts are protected and cannot be deactivated" : undefined}>
                      {emp.status === "active" ? "Deactivate" : "Activate"}
                    </Button>
                    <Button variant="destructive" onClick={() => setDeleteTarget(emp)} disabled={!canWriteEmployees || emp.user_type === "super_admin"}
                      title={emp.user_type === "super_admin" ? "Super Admin accounts are protected and cannot be deleted" : undefined}>
                      Delete
                    </Button>
                  </div>
                </details>
              ))}
            </div>
          </>
        )}

        {tab === "add" && (
          <div className="panel">
            <h4>Add New Employee</h4>
            <form className="grid-form employee-grid-form" onSubmit={handleAdd}>
              <Label>Username<Input value={form.username} onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))} required /></Label>
              <Label>Password<PasswordInput value={form.password} autoComplete="new-password" required onChange={(v) => setForm((p) => ({ ...p, password: v }))} /></Label>
              <Label>Full Name<Input value={form.full_name} onChange={(e) => setForm((p) => ({ ...p, full_name: e.target.value }))} required /></Label>
              <Label>Email<Input type="email" value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} /></Label>
              <Label>
                Phone
                <div>
                  <StaffPhoneInput 
                    value={form.phone} 
                    onChange={(val) => setForm((p) => ({ ...p, phone: val }))} 
                    required 
                  />
                </div>
              </Label>
              <Label>
                User Type
                <Select value={form.user_type} onChange={(e) => setForm((p) => ({ ...p, user_type: e.target.value as SignupForm["user_type"] }))} required>
                  {USER_TYPE_OPTIONS.map((role) => (
                    <option key={role.value} value={role.value}>{role.label}</option>
                  ))}
                </Select>
              </Label>
              <Label>
                Job Title
                <Select value={form.job_role} onChange={(e) => setForm((p) => ({ ...p, job_role: e.target.value }))} required>
                  <option value="">Select a role</option>
                  <JobTitleOptions current={form.job_role} />
                </Select>
              </Label>
              <DepartmentField value={form.department || ""} options={departmentOptions} onChange={(val) => setForm((p) => ({ ...p, department: val }))} />
              {isDoctorRole(form.job_role) && (
                <DoctorNameField id="add-doctor" value={form.doctor_name} doctors={doctors} onChange={pickDoctorForAdd} />
              )}
              {form.user_type !== "admin" && (
                <ModuleAccessPanel
                  selectedModules={form.module_access}
                  onChange={(modules) => setForm((p) => ({ ...p, module_access: modules }))}
                />
              )}
              {isSuperAdmin && form.user_type === "normal" && (
                <div className="span-3" style={{ padding: "12px 14px", background: "#f0fdfa", border: "1px solid #99f6e4", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontSize: "13px", fontWeight: 700, color: "#0f766e" }}>Bill Editing Access (Super Admin Grant)</div>
                    <div style={{ fontSize: "12px", color: "#475569" }}>Allows this user to edit Lab, Service, Pharmacy OP &amp; IP bills. Not available for regular Admin accounts.</div>
                  </div>
                  <label style={{ display: "inline-flex", flexDirection: "row", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 700, color: "#0f172a", cursor: "pointer", whiteSpace: "nowrap" }}>
                    <Checkbox
                      checked={(form.module_access || []).includes("bill-edit")}
                      onChange={() => {
                        setForm((p) => {
                          const cur = p.module_access || [];
                          const has = cur.includes("bill-edit");
                          return {
                            ...p,
                            module_access: has ? cur.filter((m) => m !== "bill-edit") : [...cur, "bill-edit"],
                          };
                        });
                      }}
                    />
                    Allow Edit Bills
                  </label>
                </div>
              )}
              <Label className="span-3">Address<Textarea rows={2} value={form.address} onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))} /></Label>
              <Label className="span-3">
                Emergency Contact
                <div>
                  <StaffPhoneInput 
                    value={form.emergency_contact} 
                    onChange={(val) => setForm((p) => ({ ...p, emergency_contact: val }))} 
                  />
                </div>
              </Label>
              <div className="form-actions span-3">
                <Button variant="primary" type="submit">Add Employee</Button>
                <Button variant="secondary" type="button" onClick={() => setForm(EMPTY_SIGNUP_FORM)}>Reset</Button>
              </div>
            </form>
          </div>
        )}

        {tab === "stats" && (
          <div>
            <div className="stat-grid">
              <StatCard label="Total Employees" value={stats.total} />
              <StatCard label="Active Employees" value={stats.active} />
              <StatCard label="Inactive Employees" value={stats.inactive} />
            </div>

            <div className="panel">
              <h4>Department Distribution</h4>
              <div className="bar-chart">
                {Object.entries(deptCounts).map(([dept, count]) => (
                  <div key={dept} className="bar-row">
                    <span>{dept}</span>
                    <div className="bar">
                      <div style={{ width: `${(count / Math.max(1, employees.length)) * 100}%` }} />
                    </div>
                    <span>{count}</span>
                  </div>
                ))}
              </div>

              <h4>Status Distribution</h4>
              <div className="bar-chart">
                {Object.entries(statusCounts).map(([status, count]) => (
                  <div key={status} className="bar-row">
                    <span>{status}</span>
                    <div className="bar">
                      <div style={{ width: `${(count / Math.max(1, employees.length)) * 100}%` }} />
                    </div>
                    <span>{count}</span>
                  </div>
                ))}
              </div>

              <h4>All Employees (Table View)</h4>
              <Table>
                <TableHead>
                  <TableCell>Employee ID</TableCell>
                  <TableCell>Name</TableCell>
                  <TableCell>User Type</TableCell>
                  <TableCell>Department</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Date Joined</TableCell>
                </TableHead>
                {employees.map((emp) => (
                  <TableRow key={`table-${emp.employee_id}`}>
                    <TableCell>{emp.employee_id}</TableCell>
                    <TableCell>{emp.full_name || emp.username}</TableCell>
                    <TableCell>{USER_TYPE_LABELS[emp.user_type || ""] || USER_TYPE_LABELS.normal}</TableCell>
                    <TableCell>{emp.department || "-"}</TableCell>
                    <TableCell>{emp.status || "-"}</TableCell>
                    <TableCell>{formatDate(emp.date_joined)}</TableCell>
                  </TableRow>
                ))}
              </Table>
            </div>
          </div>
        )}
      </TabsContent>
      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        loading={deletingEmployee}
        title="Delete employee?"
        description={
          deleteTarget
            ? `This will permanently remove ${deleteTarget.full_name || deleteTarget.username} (${deleteTarget.employee_id}).`
            : "This action cannot be undone."
        }
        confirmLabel="Delete Employee"
      />
    </section>
  );
}
