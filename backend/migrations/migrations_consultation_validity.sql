-- Doctor Scheduling: number of days after a paid consultation during which the
-- same doctor charges the review fee. NULL / 0 = no validity window (old behaviour).
ALTER TABLE doctor_schedules ADD COLUMN IF NOT EXISTS consultation_validity_days INTEGER;
-- Which rate an OP visit was billed at ('consultation', 'review', 'free_followup',
-- 'emergency'); the start of a validity window is the last 'consultation' visit.
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS fee_kind TEXT;
