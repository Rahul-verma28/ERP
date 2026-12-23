-- Full and final settlement: one per person who leaves. A draft is worked out live; finalising
-- keeps the lines, paying it posts one entry to the books.
CREATE TABLE public.hr_settlements (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    employee_id uuid NOT NULL,
    number character varying(40) NOT NULL,
    exit_on date NOT NULL,
    status character varying(8) DEFAULT 'draft'::character varying NOT NULL,
    leave_days numeric(5,1),
    notice_days integer,
    pay_gratuity boolean DEFAULT true NOT NULL,
    extras jsonb DEFAULT '[]'::jsonb NOT NULL,
    extra_deductions jsonb DEFAULT '[]'::jsonb NOT NULL,
    login_off boolean DEFAULT false NOT NULL,
    login_off_at timestamp with time zone,
    items_returned boolean DEFAULT false NOT NULL,
    notes text,
    salary_included boolean DEFAULT false NOT NULL,
    earnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    deductions jsonb DEFAULT '[]'::jsonb NOT NULL,
    employer jsonb DEFAULT '[]'::jsonb NOT NULL,
    details jsonb,
    gross_paise bigint DEFAULT 0 NOT NULL,
    deductions_paise bigint DEFAULT 0 NOT NULL,
    net_paise bigint DEFAULT 0 NOT NULL,
    employer_paise bigint DEFAULT 0 NOT NULL,
    finalised_at timestamp with time zone,
    paid_on date,
    account_id uuid,
    journal_id uuid,
    version integer DEFAULT 1 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hr_settlements_pkey PRIMARY KEY (id),
    CONSTRAINT hr_settlements_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT hr_settlements_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX hr_settlements_employee_id_key ON public.hr_settlements USING btree (employee_id);
CREATE INDEX hr_settlements_tenant_id_status_idx ON public.hr_settlements USING btree (tenant_id, status);
ALTER TABLE public.hr_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.hr_settlements FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.hr_settlements USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.hr_settlements TO app_user;
