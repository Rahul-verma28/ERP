-- Attendance machines (eSSL / ZKTeco over ADMS): the machines, the people enrolled on them (ID and
-- name only, never fingerprints or faces), every punch, and the employee's code on the machine.

ALTER TABLE public.employees ADD COLUMN device_code character varying(20);
CREATE UNIQUE INDEX employees_tenant_id_device_code_key ON public.employees USING btree (tenant_id, device_code);

CREATE TABLE public.hr_devices (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    serial_number character varying(40) NOT NULL,
    branch_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    last_seen_at timestamp with time zone,
    last_punch_at timestamp with time zone,
    last_ip character varying(64),
    info jsonb,
    att_stamp character varying(20),
    oper_stamp character varying(20),
    pending_command character varying(200),
    command_id integer DEFAULT 0 NOT NULL,
    command_sent_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hr_devices_pkey PRIMARY KEY (id),
    CONSTRAINT hr_devices_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX hr_devices_serial_number_key ON public.hr_devices USING btree (serial_number);
CREATE INDEX hr_devices_tenant_id_idx ON public.hr_devices USING btree (tenant_id);
ALTER TABLE public.hr_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.hr_devices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.hr_devices USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.hr_devices TO app_user;

CREATE TABLE public.hr_device_users (
    tenant_id uuid NOT NULL,
    device_id uuid NOT NULL,
    pin character varying(20) NOT NULL,
    name text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hr_device_users_pkey PRIMARY KEY (device_id, pin),
    CONSTRAINT hr_device_users_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.hr_devices(id) ON DELETE CASCADE
);
CREATE INDEX hr_device_users_tenant_id_pin_idx ON public.hr_device_users USING btree (tenant_id, pin);
ALTER TABLE public.hr_device_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.hr_device_users FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.hr_device_users USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.hr_device_users TO app_user;

CREATE TABLE public.hr_punches (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    device_id uuid,
    employee_id uuid,
    device_code character varying(20) NOT NULL,
    punched_at timestamp with time zone NOT NULL,
    local_date date NOT NULL,
    local_time character varying(8) NOT NULL,
    state smallint DEFAULT 0 NOT NULL,
    verify smallint DEFAULT 0 NOT NULL,
    source character varying(8) DEFAULT 'device'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hr_punches_pkey PRIMARY KEY (id),
    CONSTRAINT hr_punches_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX hr_punches_tenant_id_device_code_punched_at_key ON public.hr_punches USING btree (tenant_id, device_code, punched_at);
CREATE INDEX hr_punches_tenant_id_local_date_idx ON public.hr_punches USING btree (tenant_id, local_date);
CREATE INDEX hr_punches_tenant_id_employee_id_local_date_idx ON public.hr_punches USING btree (tenant_id, employee_id, local_date);
ALTER TABLE public.hr_punches ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.hr_punches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.hr_punches USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.hr_punches TO app_user;
