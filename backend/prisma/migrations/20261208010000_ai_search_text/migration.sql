-- Smart search: keep the indexed words too, so word matches can lift results (hybrid search)
ALTER TABLE public.ai_embeddings ADD COLUMN content text NOT NULL DEFAULT '';
