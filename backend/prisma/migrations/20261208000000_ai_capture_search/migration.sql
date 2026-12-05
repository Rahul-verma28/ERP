-- AI phase 4: smart search vectors and bill capture.
-- Vectors are plain real[] (unit length, so the dot product is the cosine): no extension needed,
-- quick enough for a business's few thousand records. pgvector can replace it when one outgrows it.

CREATE TABLE public.ai_embeddings (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    model_key text NOT NULL,
    content_hash text NOT NULL,
    label text NOT NULL,
    sub text,
    owner_id uuid,
    vector real[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_embeddings_pkey PRIMARY KEY (id),
    CONSTRAINT ai_embeddings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_embeddings_type_check CHECK (entity_type = ANY (ARRAY['item'::text, 'customer'::text, 'supplier'::text, 'lead'::text, 'ticket'::text, 'task'::text]))
);
CREATE UNIQUE INDEX ai_embeddings_entity_key ON public.ai_embeddings (tenant_id, entity_type, entity_id);
ALTER TABLE public.ai_embeddings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_embeddings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_embeddings USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_embeddings TO app_user;

-- A supplier bill read by AI: what it found, the checks, and the suggested supplier and items
CREATE TABLE public.ai_captures (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    file_id uuid NOT NULL,
    status text NOT NULL,
    extracted jsonb,
    checks jsonb DEFAULT '[]'::jsonb NOT NULL,
    draft jsonb,
    request_id uuid,
    error text,
    bill_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_captures_pkey PRIMARY KEY (id),
    CONSTRAINT ai_captures_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_captures_status_check CHECK (status = ANY (ARRAY['read'::text, 'failed'::text, 'used'::text]))
);
CREATE INDEX ai_captures_tenant_idx ON public.ai_captures (tenant_id, created_at DESC);
ALTER TABLE public.ai_captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_captures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_captures USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,UPDATE ON TABLE public.ai_captures TO app_user;
