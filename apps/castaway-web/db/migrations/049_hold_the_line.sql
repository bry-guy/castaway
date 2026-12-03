-- Hold the Line: keep a ball on a board between two holes by pulling two ropes while balancing on a beam, for as
-- long as you can. Every game has its own wind seed, so everyone's real runs get the same gusts. Players get
-- unlimited real runs while it's open; the best counts. The page saves "start" when the ball is released, a
-- heartbeat every ~2 s and "end" when the run is over, so the server keeps the clock: a run lasts from start to end,
-- and at most until 2.5 s after its last heartbeat (a closed tab or a reload ends it there).
CREATE TABLE hold_games (
    id BIGSERIAL PRIMARY KEY,
    public_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    instance_id BIGINT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    episode_number INTEGER NOT NULL,
    opens_at TIMESTAMPTZ NOT NULL,
    cutoff_at TIMESTAMPTZ NOT NULL CHECK (cutoff_at > opens_at),
    wind_seed BIGINT NOT NULL DEFAULT (floor(random() * 4294967295) + 1)::bigint CHECK (wind_seed BETWEEN 1 AND 4294967295),
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (instance_id, episode_number)
);

CREATE TABLE hold_runs (
    id BIGSERIAL PRIMARY KEY,
    game_id BIGINT NOT NULL REFERENCES hold_games(id) ON DELETE CASCADE,
    participant_id BIGINT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL,
    heartbeat_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    cause TEXT CHECK (cause IN ('ball', 'fell'))
);

CREATE INDEX hold_runs_game_participant_idx ON hold_runs (game_id, participant_id, id);
