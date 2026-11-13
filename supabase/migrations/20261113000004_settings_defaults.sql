-- Default app_settings (SPEC §8, §10.5). These must live in a migration: seed.sql does not run on the hosted project.
-- Prices are per 1M tokens (llm_*), per minute (stt), per 1000 characters (tts), per 1000 results (apify); they
-- are edited without a release. Haiku 5.5 cache prices are not in SPEC §10.5: assumed 0.1x (read) and 1.25x (write) of input. TODO(spec): re-check every price when the service is connected.
insert into app_settings (key, value) values
  ('monthly_cap_usd', '30'),
  ('daily_voice_seconds', '360'),
  ('daily_text_messages', '100'),
  ('daily_script_jobs', '10'),
  ('paused', 'false'),
  ('prices', '{
    "claude-haiku-5-5": {"in": 0.10, "out": 0.50, "cache_read": 0.01, "cache_write": 0.125},
    "claude-opus-5-5":  {"in": 4.00, "out": 20.00, "cache_read": 0.20, "cache_write": 5.00, "batch_factor": 0.5},
    "stt_per_min": 0.006,
    "tts_per_1k_chars": 0.04,
    "apify_per_1k_results": 2.6
  }'),
  ('voices', '{"v1": {"label": "Голос 1", "voice_id": null}, "v2": {"label": "Голос 2", "voice_id": null}, "v3": {"label": "Голос 3", "voice_id": null}}'),
  ('cap_notified', '{"month": null, "level": 0}')
on conflict (key) do nothing;
