-- Fire Making: shave magnesium, strike flint, fan the ember into a flame, and build a teepee fire high enough
-- to burn through the rope above your station. Each player gets one timed run per game (no pre-game practice);
-- the page saves progress at start, on every stage change or fire-out, and when the rope burns through, so the
-- server keeps the clock from the first save to the finish. A reload resets the fire to Shavings and keeps the
-- clock running.
CREATE TABLE fire_games (
    id BIGSERIAL PRIMARY KEY,
    public_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    instance_id BIGINT NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    episode_number INTEGER NOT NULL,
    opens_at TIMESTAMPTZ NOT NULL,
    cutoff_at TIMESTAMPTZ NOT NULL CHECK (cutoff_at > opens_at),
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (instance_id, episode_number)
);

CREATE TABLE fire_plays (
    game_id BIGINT NOT NULL REFERENCES fire_games(id) ON DELETE CASCADE,
    participant_id BIGINT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL,
    stage INTEGER NOT NULL DEFAULT 1 CHECK (stage BETWEEN 1 AND 5), -- 1 shave, 2 flint, 3 blow, 4 build, 5 won
    best_stage INTEGER NOT NULL DEFAULT 1 CHECK (best_stage BETWEEN 1 AND 5),
    outs INTEGER NOT NULL DEFAULT 0 CHECK (outs >= 0),
    finished_at TIMESTAMPTZ CHECK (finished_at IS NULL OR stage = 5),
    PRIMARY KEY (game_id, participant_id)
);
