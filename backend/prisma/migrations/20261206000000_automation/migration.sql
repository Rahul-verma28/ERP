-- Automation (AI & Automation design, phase 2): rules (trigger → conditions → steps), one run per
-- rule and trigger, each step's result, and a business-wide pause switch.

CREATE TABLE public.automation_rules (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    owner_user_id uuid NOT NULL,
    trigger jsonb NOT NULL,
    trigger_type text NOT NULL,
    trigger_event text,
    conditions jsonb DEFAULT '{"match":"all","items":[]}'::jsonb NOT NULL,
    steps jsonb NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    template_key text,
    webhook_token text,
    webhook_secret text,
    state jsonb DEFAULT '{}'::jsonb NOT NULL,
    fail_streak integer DEFAULT 0 NOT NULL,
    last_run_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT automation_rules_pkey PRIMARY KEY (id),
    CONSTRAINT automation_rules_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT automation_rules_status_check CHECK (status = ANY (ARRAY['active'::text, 'inactive'::text])),
    CONSTRAINT automation_rules_trigger_check CHECK (trigger_type = ANY (ARRAY['event'::text, 'date'::text, 'schedule'::text, 'webhook'::text]))
);
CREATE INDEX automation_rules_event_idx ON public.automation_rules (tenant_id, trigger_event) WHERE status = 'active'::text;
CREATE INDEX automation_rules_type_idx ON public.automation_rules (trigger_type) WHERE status = 'active'::text;
CREATE UNIQUE INDEX automation_rules_webhook_key ON public.automation_rules (webhook_token) WHERE webhook_token IS NOT NULL;
ALTER TABLE public.automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.automation_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.automation_rules USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.automation_rules TO app_user;

-- One run per (rule, trigger key): an event id, a record + date, a schedule hour or a webhook call.
-- A repeated event never runs a rule twice.
CREATE TABLE public.automation_runs (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    rule_id uuid NOT NULL,
    rule_version integer NOT NULL,
    trigger_key text NOT NULL,
    record_type text,
    record_id uuid,
    status text DEFAULT 'queued'::text NOT NULL,
    depth integer DEFAULT 0 NOT NULL,
    step_index integer DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT automation_runs_pkey PRIMARY KEY (id),
    CONSTRAINT automation_runs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT automation_runs_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.automation_rules(id) ON DELETE CASCADE,
    CONSTRAINT automation_runs_status_check CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'waiting'::text, 'done'::text, 'failed'::text, 'skipped'::text, 'cancelled'::text]))
);
CREATE UNIQUE INDEX automation_runs_trigger_key ON public.automation_runs (rule_id, trigger_key);
CREATE INDEX automation_runs_due_idx ON public.automation_runs (next_at) WHERE status = ANY (ARRAY['queued'::text, 'waiting'::text]);
CREATE INDEX automation_runs_tenant_idx ON public.automation_runs (tenant_id, created_at DESC);
ALTER TABLE public.automation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.automation_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.automation_runs USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,UPDATE ON TABLE public.automation_runs TO app_user;

CREATE TABLE public.automation_run_steps (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    run_id uuid NOT NULL,
    step_no integer NOT NULL,
    type text NOT NULL,
    status text NOT NULL,
    attempt integer DEFAULT 1 NOT NULL,
    output jsonb,
    error text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT automation_run_steps_pkey PRIMARY KEY (id),
    CONSTRAINT automation_run_steps_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT automation_run_steps_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.automation_runs(id) ON DELETE CASCADE,
    CONSTRAINT automation_run_steps_status_check CHECK (status = ANY (ARRAY['done'::text, 'failed'::text, 'skipped'::text, 'waiting'::text]))
);
CREATE INDEX automation_run_steps_run_idx ON public.automation_run_steps (run_id, step_no);
ALTER TABLE public.automation_run_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.automation_run_steps FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.automation_run_steps USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT ON TABLE public.automation_run_steps TO app_user;

-- "Pause all automations" for one business
CREATE TABLE public.automation_settings (
    tenant_id uuid NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    paused_at timestamp with time zone,
    paused_by uuid,
    CONSTRAINT automation_settings_pkey PRIMARY KEY (tenant_id),
    CONSTRAINT automation_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);
ALTER TABLE public.automation_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.automation_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.automation_settings USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,UPDATE ON TABLE public.automation_settings TO app_user;
