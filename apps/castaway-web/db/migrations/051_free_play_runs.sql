-- Free play runs: completed unscored "for fun" plays across all solo games.
-- Keyed by Discord user (not participant_id) so signed-in non-members can play and track personal bests.
-- Completely isolated from season game tables, episode results, and bonus_point_ledger.
CREATE TABLE free_play_runs (
    id BIGSERIAL PRIMARY KEY,
    discord_user_id TEXT NOT NULL,
    game_kind TEXT NOT NULL CHECK (game_kind IN (
        'free_the_block',
        'fire_making',
        'hold_the_line',
        'stack_em_up',
        'tilt_table',
        'inside_track',
        'castawordle',
        'scramble'
    )),
    seed TEXT NOT NULL DEFAULT '',
    difficulty TEXT NOT NULL DEFAULT '' CHECK (difficulty IN ('', 'easy', 'medium', 'hard')),
    solved BOOLEAN NOT NULL DEFAULT TRUE,
    score INTEGER,
    duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_free_play_runs_user_game
    ON free_play_runs (discord_user_id, game_kind, played_at DESC);
