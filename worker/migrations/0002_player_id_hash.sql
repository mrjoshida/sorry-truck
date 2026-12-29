ALTER TABLE scores ADD COLUMN player_id_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_scores_player_hash
  ON scores (player_id_hash)
  WHERE player_id_hash IS NOT NULL;
