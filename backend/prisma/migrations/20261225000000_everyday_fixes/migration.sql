-- Did this bill take GST credit? Decided on the day it is entered, by the business's GST status then
-- (Sections 10(4) and 16 CGST Act), and kept with it: registering or moving to composition later
-- leaves earlier months alone.
ALTER TABLE purchase_documents ADD COLUMN itc_claimed boolean NOT NULL DEFAULT true;
ALTER TABLE expenses ADD COLUMN itc_claimed boolean NOT NULL DEFAULT true;

-- Older bills: as the books show them today, also in locked months (no figure moves)
SELECT set_config('app.books_lock_off', '1', false);
UPDATE purchase_documents d SET itc_claimed = false FROM tenants t
  WHERE t.id = d.tenant_id AND (coalesce(t.gstin, '') = '' OR coalesce((t.preferences->'taxes'->>'composition')::boolean, (t.profile->>'composition')::boolean, false));
UPDATE expenses e SET itc_claimed = false FROM tenants t
  WHERE t.id = e.tenant_id AND (coalesce(t.gstin, '') = '' OR coalesce((t.preferences->'taxes'->>'composition')::boolean, (t.profile->>'composition')::boolean, false));
SELECT set_config('app.books_lock_off', '', false);

-- Leave that moves to the next year: at most this many days (empty = all of it)
ALTER TABLE leave_types ADD COLUMN carry_max_days numeric(5, 1);
