-- Three ElevenLabs voices (SPEC §8 app_settings.voices, §17.2), chosen 16.11.2026: the owner asked for ready-made
-- voices instead of the Voice Library. The legacy default voices (Sarah, Laura, Jessica, ...) expire on 31.12.2026
-- (elevenlabs.io help: "What are Default voices?"), so their suggested replacements are used:
--   v1 Talia  - Warm Soft Guide      (replaces Sarah)    -> «спокойный продюсер»
--   v2 Jade   - Upbeat and Natural   (replaces Jessica)  -> «с юмором»
--   v3 Elara  - Crisp Pro Narrator   (replaces Laura)    -> «строгая подруга»
-- TODO(spec): API access without "Add to my voices" and the quality of Russian on Flash v2.5 are checked on the
-- first live turn; swap the ids here (new migration) if a voice does not fit.
update app_settings
   set value = '{
     "v1": {"label": "Тёплый", "voice_id": "OZ0L6eISlOejga3XjDFt"},
     "v2": {"label": "Живой", "voice_id": "g7LVvkPWALzPxOQbF6OE"},
     "v3": {"label": "Чёткий", "voice_id": "WQP7cQUF5aAS6Axh5yaa"}
   }'::jsonb,
       updated_at = now()
 where key = 'voices';
