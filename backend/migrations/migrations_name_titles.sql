-- Patient name titles (Mr., Mrs., ...) offered at registration and pre-booking, one list per hospital.
-- No row means the hospital still uses the built-in list.
CREATE TABLE IF NOT EXISTS hospital_name_titles (
    hospital_id integer PRIMARY KEY,
    titles jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
