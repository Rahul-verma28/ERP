-- Ask AHEAD (AI & Automation design, phase 3): each person's chats. Deleted after the business's
-- "Keep chat history for" days; usage counts stay in ai_requests.

CREATE TABLE public.ai_conversations (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_conversations_pkey PRIMARY KEY (id),
    CONSTRAINT ai_conversations_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE
);
CREATE INDEX ai_conversations_user_idx ON public.ai_conversations (tenant_id, user_id, updated_at DESC);
ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_conversations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_conversations USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_conversations TO app_user;

CREATE TABLE public.ai_messages (
    id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    role text NOT NULL,
    content text NOT NULL,
    sources jsonb DEFAULT '[]'::jsonb NOT NULL,
    tools jsonb DEFAULT '[]'::jsonb NOT NULL,
    verified boolean,
    unverified jsonb DEFAULT '[]'::jsonb NOT NULL,
    credits integer DEFAULT 0 NOT NULL,
    model_key text,
    feedback text,
    feedback_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_messages_pkey PRIMARY KEY (id),
    CONSTRAINT ai_messages_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE,
    CONSTRAINT ai_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
    CONSTRAINT ai_messages_role_check CHECK (role = ANY (ARRAY['user'::text, 'assistant'::text])),
    CONSTRAINT ai_messages_feedback_check CHECK (feedback IS NULL OR feedback = ANY (ARRAY['up'::text, 'down'::text]))
);
CREATE INDEX ai_messages_conversation_idx ON public.ai_messages (conversation_id, created_at);
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ONLY public.ai_messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON public.ai_messages USING ((tenant_id = public.app_tenant())) WITH CHECK ((tenant_id = public.app_tenant()));
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.ai_messages TO app_user;
