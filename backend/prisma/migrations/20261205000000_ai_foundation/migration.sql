-- AI foundation (AI & Automation design, phase 1): the routing config the Console signs, each
-- business's AI settings and caps, a generic usage wallet with an append-only ledger, and one row
-- per AI call. Prompts and answers are never stored here, only counts.

-- Which providers, models and task profiles this installation uses (one row: 'current').
-- Signed by the Console with the licence key; no tenant data, so no row-level security.
CREATE TABLE public.ai_routing (
    id text DEFAULT 'current'::text NOT NULL,
    version integer NOT NULL,
    token text,
    config jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_routing_pkey PRIMARY KEY (id),
    CONSTRAINT ai_routing_one_row CHECK (id = 'current'::text)
);
GRANT SELECT ON TABLE public.ai_routing TO app_user;

-- Settings → AI. AI starts off; switching it on records who agreed to the AI notice and when.
CREATE TABLE public.ai_settings (
    tenant_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    consented_at timestamp with time zone,
    consented_by uuid,
    features jsonb DEFAULT '{}'::jsonb NOT NULL,
    quality text DEFAULT 'economy'::text NOT NULL,
    allow_free_models boolean DEFAULT false NOT NULL,
    hide_amounts boolean DEFAULT true NOT NULL,
    india_only boolean DEFAULT false NOT NULL,
    history_days integer DEFAULT 90 NOT NULL,
    person_cap_pct integer DEFAULT 20 NOT NULL,
    alerts boolean DEFAULT true NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_settings_pkey PRIMARY KEY (tenant_id),
    CONSTRAINT ai_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_settings_quality_check CHECK (quality = ANY (ARRAY['free'::text, 'economy'::text, 'balanced'::text, 'best'::text])),
    CONSTRAINT ai_settings_history_check CHECK (history_days = ANY (ARRAY[30, 90, 365])),
    CONSTRAINT ai_settings_cap_check CHECK (person_cap_pct >= 0 AND person_cap_pct <= 100)
);
ALTER TABLE public.ai_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_settings USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_settings TO app_user;

-- Monthly cap for a whole role (per_person = false), each person in a role (true), or one person
CREATE TABLE public.ai_quota_rules (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    role_id uuid,
    user_id uuid,
    per_person boolean DEFAULT false NOT NULL,
    monthly_cap integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_quota_rules_pkey PRIMARY KEY (id),
    CONSTRAINT ai_quota_rules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_quota_rules_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE,
    CONSTRAINT ai_quota_rules_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE,
    CONSTRAINT ai_quota_rules_target_check CHECK ((role_id IS NULL) <> (user_id IS NULL)),
    CONSTRAINT ai_quota_rules_cap_check CHECK (monthly_cap >= 0 AND monthly_cap <= 10000000)
);
CREATE UNIQUE INDEX ai_quota_rules_role_key ON public.ai_quota_rules (tenant_id, role_id) WHERE role_id IS NOT NULL;
CREATE UNIQUE INDEX ai_quota_rules_user_key ON public.ai_quota_rules (tenant_id, user_id) WHERE user_id IS NOT NULL;
ALTER TABLE public.ai_quota_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_quota_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_quota_rules USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_quota_rules TO app_user;

-- One wallet per business, meter and period. Meter 'ai_credits' now; sms, whatsapp, storage later.
-- used and reserved are a cached sum of the ledger, kept in step in the same transaction.
CREATE TABLE public.usage_wallets (
    tenant_id uuid NOT NULL,
    meter text NOT NULL,
    period_start date NOT NULL,
    allowance integer NOT NULL,
    used integer DEFAULT 0 NOT NULL,
    reserved integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT usage_wallets_pkey PRIMARY KEY (tenant_id, meter, period_start),
    CONSTRAINT usage_wallets_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT usage_wallets_meter_check CHECK (meter = ANY (ARRAY['ai_credits'::text, 'sms'::text, 'whatsapp'::text, 'automation_runs'::text])),
    CONSTRAINT usage_wallets_counts_check CHECK (used >= 0 AND reserved >= 0 AND allowance >= 0)
);
ALTER TABLE public.usage_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.usage_wallets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.usage_wallets USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,UPDATE ON TABLE public.usage_wallets TO app_user;

-- Append-only: every reserve, settle, release, grant. No update or delete for the app.
CREATE TABLE public.usage_ledger (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    meter text NOT NULL,
    period_start date NOT NULL,
    kind text NOT NULL,
    amount integer NOT NULL,
    user_id uuid,
    request_id uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT usage_ledger_pkey PRIMARY KEY (id),
    CONSTRAINT usage_ledger_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT usage_ledger_kind_check CHECK (kind = ANY (ARRAY['reserve'::text, 'settle'::text, 'release'::text, 'grant'::text, 'expire'::text]))
);
CREATE INDEX usage_ledger_tenant_idx ON public.usage_ledger (tenant_id, meter, period_start, created_at DESC);
ALTER TABLE public.usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.usage_ledger USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT ON TABLE public.usage_ledger TO app_user;

-- One row per AI call: who, which feature and model, tokens, credits, time, outcome. No text.
CREATE TABLE public.ai_requests (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    role_id uuid,
    feature text NOT NULL,
    profile text NOT NULL,
    quality text NOT NULL,
    model_key text,
    prompt_version text NOT NULL,
    trace_id text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    period_start date NOT NULL,
    tokens_in integer DEFAULT 0 NOT NULL,
    tokens_out integer DEFAULT 0 NOT NULL,
    credits_reserved integer DEFAULT 0 NOT NULL,
    credits integer DEFAULT 0 NOT NULL,
    cost_usd numeric(12,6) DEFAULT 0 NOT NULL,
    ms integer,
    first_token_ms integer,
    attempts integer DEFAULT 0 NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT ai_requests_pkey PRIMARY KEY (id),
    CONSTRAINT ai_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_requests_status_check CHECK (status = ANY (ARRAY['running'::text, 'ok'::text, 'failed'::text, 'cancelled'::text, 'refused'::text]))
);
CREATE INDEX ai_requests_tenant_idx ON public.ai_requests (tenant_id, created_at DESC);
CREATE INDEX ai_requests_period_idx ON public.ai_requests (tenant_id, period_start, user_id);
CREATE INDEX ai_requests_running_idx ON public.ai_requests (created_at) WHERE status = 'running'::text;
ALTER TABLE public.ai_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_requests USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,UPDATE ON TABLE public.ai_requests TO app_user;
