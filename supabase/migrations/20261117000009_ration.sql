-- Stage 2, ration (SPEC §4.6, §10). No new tables: nutrition_profiles, food_log and weight_log are in 0001 with RLS
-- (the client reads, the server writes). The server validates every value; these checks are the second line, so a
-- bug in a function cannot store a height of 3 cm or a norm below the floor.

alter table nutrition_profiles
  add constraint nutrition_birth_year_check check (birth_year between 1900 and 2100),
  add constraint nutrition_height_check check (height_cm between 100 and 250),
  add constraint nutrition_weight_check check (weight_kg between 30 and 300),
  add constraint nutrition_goal_weight_check check (goal_weight_kg between 30 and 300),
  -- §10.1: the norm is never below 1200 kcal (women) / 1500 kcal (men); null while the profile is incomplete
  add constraint nutrition_daily_kcal_check check (daily_kcal between 1200 and 9000);

alter table food_log
  add constraint food_log_name_check check (char_length(name) between 1 and 80),
  add constraint food_log_qty_check check (qty > 0),
  add constraint food_log_unit_check check (char_length(unit) <= 20);
