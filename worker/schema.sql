CREATE TABLE IF NOT EXISTS scores (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL DEFAULT 'sorry-world',
  name TEXT NOT NULL,
  apologies_owed INTEGER NOT NULL CHECK (apologies_owed >= 0),
  apologies_yelled INTEGER NOT NULL CHECK (apologies_yelled >= 0),
  max_stars INTEGER NOT NULL CHECK (max_stars >= 0 AND max_stars <= 5),
  survival_sec INTEGER NOT NULL CHECK (survival_sec >= 1 AND survival_sec <= 3600),
  created_at TEXT NOT NULL,
  player_id_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_scores_rank
  ON scores (apologies_owed DESC, survival_sec DESC);

CREATE INDEX IF NOT EXISTS idx_scores_game_rank
  ON scores (game_id, apologies_owed DESC, survival_sec DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_scores_game_player_hash
  ON scores (game_id, player_id_hash)
  WHERE player_id_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS rate_limits (
  ip_hash TEXT PRIMARY KEY,
  window_start_ms INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
