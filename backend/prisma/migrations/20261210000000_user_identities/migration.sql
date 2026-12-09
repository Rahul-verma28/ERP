-- Sign in with Google / Microsoft: the provider accounts linked to a person. A platform table
-- like user_sessions: no tenant_id, never granted to app_user.
CREATE TABLE public.user_identities (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    provider character varying(20) NOT NULL,
    subject text NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT user_identities_pkey PRIMARY KEY (id),
    CONSTRAINT user_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX user_identities_provider_subject_key ON public.user_identities USING btree (provider, subject);
CREATE UNIQUE INDEX user_identities_user_id_provider_key ON public.user_identities USING btree (user_id, provider);
