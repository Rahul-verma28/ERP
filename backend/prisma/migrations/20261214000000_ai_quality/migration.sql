-- AI quality and safety (AI plan, phase A): each AI call notes safety flags (an injection attempt
-- in the question or in record text, an answer that repeated the hidden rules) for the quality report.

ALTER TABLE public.ai_requests ADD COLUMN flags text[] DEFAULT '{}'::text[] NOT NULL;
CREATE INDEX ai_requests_flagged_idx ON public.ai_requests (created_at) WHERE flags <> '{}'::text[];
