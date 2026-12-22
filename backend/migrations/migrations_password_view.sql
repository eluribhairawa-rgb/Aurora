-- Encrypted copy of the password so a Super Admin can view it (never exposed to anyone else).
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_enc TEXT;
