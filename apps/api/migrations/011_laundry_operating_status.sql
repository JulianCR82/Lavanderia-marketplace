-- US-002.03: keep every existing status and add concurrency control and an audit trail.
ALTER TABLE laundries ADD COLUMN status_version integer NOT NULL DEFAULT 0
  CHECK (status_version >= 0);

CREATE TABLE laundry_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  laundry_id uuid NOT NULL REFERENCES laundries(id) ON DELETE RESTRICT,
  actor_account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL,
  previous_status laundry_status NOT NULL,
  new_status laundry_status NOT NULL,
  previous_version integer NOT NULL CHECK (previous_version >= 0),
  new_version integer NOT NULL CHECK (new_version = previous_version + 1),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (actor_account_id, request_id),
  UNIQUE (laundry_id, new_version),
  CHECK ((previous_status='PENDING' AND new_status='ACTIVE')
      OR (previous_status='ACTIVE' AND new_status='SUSPENDED')
      OR (previous_status='SUSPENDED' AND new_status='ACTIVE'))
);
CREATE INDEX laundries_created_idx ON laundries(created_at DESC, id DESC);
