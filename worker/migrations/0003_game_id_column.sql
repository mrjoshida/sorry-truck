ALTER TABLE scores ADD COLUMN game_id TEXT NOT NULL DEFAULT 'sorry-world';

DROP INDEX IF EXISTS idx_scores_player_hash;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scores_game_player_hash
  ON scores (game_id, player_id_hash)
  WHERE player_id_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scores_game_rank
  ON scores (game_id, apologies_owed DESC, survival_sec DESC);
