-- Books lock (Finance > Setup): entries dated on or before tenants.preferences.finance.lockedUpTo
-- can't be added, changed or removed. Kept in the database so no screen, import or job can miss it.
-- What does not move the books (paid amount and status of an old invoice, notes, attachments) stays open.

CREATE FUNCTION books_locked_up_to(t uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT nullif(preferences->'finance'->>'lockedUpTo', '')::date FROM public.tenants WHERE id = t
$$;

-- Does this row count in the books? Drafts, cancelled papers, quotations and orders do not.
CREATE FUNCTION books_row_counts(tbl text, r jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE tbl
    WHEN 'sales_documents' THEN r->>'kind' IN ('invoice', 'credit_note', 'debit_note', 'opening_balance') AND r->>'status' NOT IN ('draft', 'cancelled')
    WHEN 'purchase_documents' THEN (r->>'kind' = 'purchase_bill' AND r->>'status' NOT IN ('draft', 'cancelled')) OR (r->>'kind' = 'purchase_return' AND r->>'status' = 'issued')
    WHEN 'fin_accounts' THEN coalesce((r->>'opening_paise')::bigint, 0) <> 0
    ELSE true
  END
$$;

-- Arguments: the date column, then the columns that change the books
CREATE FUNCTION books_lock_check() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  o_on date;
  n_on date;
  same boolean := true;
  locked date;
BEGIN
  -- Renaming a category renames it on old entries too; no figure moves (finance/service.ts)
  IF coalesce(current_setting('app.books_lock_off', true), '') = '1' THEN RETURN coalesce(NEW, OLD); END IF;

  IF o IS NOT NULL AND books_row_counts(TG_TABLE_NAME, o) THEN
    o_on := coalesce(o->>TG_ARGV[0], ((o->>'created_at')::timestamptz AT TIME ZONE 'Asia/Kolkata')::date::text)::date;
  END IF;
  IF n IS NOT NULL AND books_row_counts(TG_TABLE_NAME, n) THEN
    n_on := coalesce(n->>TG_ARGV[0], ((n->>'created_at')::timestamptz AT TIME ZONE 'Asia/Kolkata')::date::text)::date;
  END IF;
  IF o_on IS NULL AND n_on IS NULL THEN RETURN coalesce(NEW, OLD); END IF;

  IF o_on IS NOT NULL AND n_on IS NOT NULL THEN
    FOR i IN 0 .. TG_NARGS - 1 LOOP
      IF o->>TG_ARGV[i] IS DISTINCT FROM n->>TG_ARGV[i] THEN same := false; END IF;
    END LOOP;
    IF same THEN RETURN NEW; END IF;
  END IF;

  locked := books_locked_up_to(coalesce(n->>'tenant_id', o->>'tenant_id')::uuid);
  IF locked IS NOT NULL AND least(o_on, n_on) <= locked THEN
    RAISE EXCEPTION 'BOOKS_LOCKED:%', locked;
  END IF;
  RETURN coalesce(NEW, OLD);
END
$$;

CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON sales_documents FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('issue_date', 'kind', 'number', 'contact_id', 'taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'total_paise');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON purchase_documents FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('issue_date', 'kind', 'number', 'contact_id', 'taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'total_paise', 'reverse_charge');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON payments_received FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('paid_on', 'amount_paise', 'method', 'account_id', 'contact_id', 'document_id');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON supplier_payments FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('paid_on', 'amount_paise', 'method', 'account_id', 'contact_id', 'document_id');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON expenses FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('paid_on', 'amount_paise', 'gst_paise', 'taxable_paise', 'category', 'method', 'account_id', 'vendor_gstin', 'payee');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON incomes FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('received_on', 'amount_paise', 'category', 'account_id', 'payer');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON fin_transfers FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('transfer_on', 'amount_paise', 'charges_paise', 'from_account_id', 'to_account_id');
-- A journal's lines are saved with it, and every save raises its version
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON journals FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('journal_on', 'version');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON stock_moves FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('move_date', 'item_id', 'location_id', 'quantity', 'value_paise');
CREATE TRIGGER books_lock BEFORE INSERT OR UPDATE OR DELETE ON fin_accounts FOR EACH ROW
  EXECUTE FUNCTION books_lock_check('opening_date', 'opening_paise');
