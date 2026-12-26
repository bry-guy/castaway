-- Fire Making counts only time spent playing: the page reports its running play time (elapsed_ms) with each
-- save, and a reload resumes the same run at the start of its stage. NULL keeps the old wall clock
-- (finished_at - started_at) for runs saved without it. Runs still in progress start counting from 0 when the
-- player comes back, because their earlier play time was never recorded.
ALTER TABLE fire_plays ADD COLUMN active_ms BIGINT CHECK (active_ms IS NULL OR active_ms >= 0);
UPDATE fire_plays SET active_ms = 0 WHERE finished_at IS NULL;
