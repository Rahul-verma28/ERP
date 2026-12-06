-- Morning summary (AI & Automation design, phase 6): people who asked for a daily summary of
-- their business by email, and each summary sent (facts counted in code, words by AI).

CREATE TABLE public.ai_digest_people (
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    hour integer DEFAULT 8 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_digest_people_pkey PRIMARY KEY (tenant_id, user_id),
    CONSTRAINT ai_digest_people_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_digest_people_hour_check CHECK (hour BETWEEN 5 AND 11)
);
ALTER TABLE public.ai_digest_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_digest_people FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_digest_people USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_digest_people TO app_user;

CREATE TABLE public.ai_digests (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    for_date date NOT NULL,
    facts jsonb DEFAULT '[]'::jsonb NOT NULL,
    text text NOT NULL,
    by_ai boolean DEFAULT false NOT NULL,
    credits integer DEFAULT 0 NOT NULL,
    emailed_to text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_digests_pkey PRIMARY KEY (id),
    CONSTRAINT ai_digests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX ai_digests_day_key ON public.ai_digests (tenant_id, user_id, for_date);
ALTER TABLE public.ai_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_digests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_digests USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_digests TO app_user;
