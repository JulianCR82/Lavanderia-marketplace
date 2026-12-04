-- US-002.01: preserve existing laundries; only new self-registrations require these details.
ALTER TABLE laundries
  ADD COLUMN address text CHECK (length(address) BETWEEN 5 AND 200),
  ADD COLUMN address_complement text CHECK (length(address_complement) <= 120),
  ADD COLUMN contact_phone text CHECK (contact_phone ~ '^\+57[1-9][0-9]{9}$');

-- Records the actor and explicit consent without storing session tokens or credentials.
CREATE TABLE laundry_registrations (
  laundry_id uuid PRIMARY KEY REFERENCES laundries(id) ON DELETE RESTRICT,
  owner_account_id uuid NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
  consent_version text NOT NULL CHECK (consent_version = 'exclusive-work-v1'),
  created_at timestamptz NOT NULL DEFAULT now()
);
