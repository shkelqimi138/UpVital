-- UpVital's Postgres schema, used for local setup and database migrations.
create extension if not exists pgcrypto;

-- Users and sessions are managed by Supabase Auth (auth.users) — no custom
-- users/sessions tables here. App tables reference auth.users(id) directly.

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  birthdate date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- profiles predates the timezone column (added in Stage 5) and the goals/notification
-- columns (added in Stage 6) — CREATE TABLE IF NOT EXISTS above won't backfill columns
-- onto an already-existing table, so add them explicitly.
alter table profiles add column if not exists timezone text not null default 'UTC';
-- Incremented by Delete my data so a workout upload prepared before the wipe cannot recreate it.
alter table profiles add column if not exists workout_write_version integer not null default 0;
alter table profiles add column if not exists step_goal integer;
alter table profiles add column if not exists sleep_goal_hours numeric;
-- Active-energy daily goal (kcal), user-set like the step/sleep goals; null = no goal shown.
alter table profiles add column if not exists active_calorie_goal integer;
alter table profiles add column if not exists notifications_enabled boolean not null default true;
-- Display name + avatar (added in the design-handoff rebuild): the redesigned Home header
-- greets the user by name and shows an avatar, and Profile shows both. Avatar falls back to
-- initials derived from the name when avatar_url is null, so no storage bucket is required.
alter table profiles add column if not exists display_name text;
alter table profiles add column if not exists avatar_url text;
-- Personal info + goals (Profile rebuild): height in cm, and a weight goal with a target date.
-- All nullable — null means "not set". Weight itself is NOT stored here; it's the time-series in
-- raw_health_samples (the Profile shows the latest logged value read-only).
alter table profiles add column if not exists height_cm integer;
-- Remember which profile/Apple Health value pairs the account has reviewed.
alter table profiles add column if not exists health_profile_answers text[] not null default '{}';
alter table profiles add column if not exists weight_goal_kg numeric;
alter table profiles add column if not exists weight_goal_target_date date;
-- AI insights & Coach consent (GDPR Art. 9 explicit consent; App Store guideline 5.1.2(i) for
-- third-party AI). Off until the user switches it on: while false, nothing about the user is
-- sent to Anthropic (no daily insight, no coach reply). The timestamp records the last change.
alter table profiles add column if not exists ai_consent boolean not null default false;
alter table profiles add column if not exists ai_consent_updated_at timestamptz;
-- Local hour (0-23) the daily AI insight is written and pushed; the user picks it in Profile.
alter table profiles add column if not exists insight_hour smallint not null default 7
  check (insight_hour between 0 and 23);

create table if not exists push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
-- The login session that registered the token (the access token's session_id claim). Pushes go
-- only while that session exists in auth.sessions, so a phone whose session ended (logout,
-- revoked, expired) gets nothing even if the app couldn't remove its token. Null = registered
-- before this column; treated as live until the app registers again.
alter table push_tokens add column if not exists session_id uuid;

create index if not exists push_tokens_user_id_idx on push_tokens(user_id);

create table if not exists daily_metrics (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  recovery_score numeric,
  sleep_score numeric,
  stress_score numeric,
  daily_score numeric,
  biological_age numeric,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

create table if not exists raw_health_samples (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  data_source text not null,
  sample_type text not null,
  value numeric,
  unit text,
  start_date timestamptz not null,
  end_date timestamptz not null,
  source_uuid text,
  created_at timestamptz not null default now(),
  unique (user_id, data_source, source_uuid)
);

create index if not exists raw_health_samples_user_type_idx on raw_health_samples(user_id, sample_type, start_date);
-- Keep a dismissed weigh-in's source UUID so sync cannot re-create it.
alter table raw_health_samples add column if not exists weight_hidden boolean not null default false;

create table if not exists workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  data_source text not null,
  workout_type text not null,
  start_date timestamptz not null,
  end_date timestamptz not null,
  duration_seconds numeric,
  calories numeric,
  avg_heart_rate numeric,
  max_heart_rate numeric,
  raw_data jsonb,
  source_uuid text,
  created_at timestamptz not null default now(),
  unique (user_id, data_source, source_uuid)
);

create index if not exists workouts_user_id_idx on workouts(user_id, start_date);

create table if not exists daily_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  content text not null,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);

-- ---------------------------------------------------------------------------
-- Row Level Security (2026-08-04 security hardening)
--
-- Each table is reached two ways:
--   1. The Express backend, connecting via DATABASE_URL as the table-OWNER
--      `postgres` role. Owners are exempt from RLS unless FORCE ROW LEVEL
--      SECURITY is set — we deliberately do NOT set it, so the backend keeps
--      full access and nothing server-side changes.
--   2. Supabase's PostgREST endpoint, reachable with the anon key that ships
--      inside the mobile app. With RLS OFF this path could read/write EVERY
--      user's rows. Enabling RLS closes it: the `anon` role gets no policy at
--      all (fully denied), and an `authenticated` user can touch only rows that
--      match their own auth.uid(). The app uses PostgREST only for auth, never
--      for these tables, so the app is unaffected.
--
-- `create policy` is not idempotent and schema.sql re-runs in full on every
-- `npm run migrate`, so each policy is dropped-if-exists first.
-- ---------------------------------------------------------------------------

alter table profiles            enable row level security;
alter table push_tokens         enable row level security;
alter table daily_metrics       enable row level security;
alter table raw_health_samples  enable row level security;
alter table workouts            enable row level security;
alter table daily_insights      enable row level security;

drop policy if exists profiles_own on profiles;
create policy profiles_own on profiles
  for all to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists push_tokens_own on push_tokens;
create policy push_tokens_own on push_tokens
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists daily_metrics_own on daily_metrics;
create policy daily_metrics_own on daily_metrics
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists raw_health_samples_own on raw_health_samples;
create policy raw_health_samples_own on raw_health_samples
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists workouts_own on workouts;
create policy workouts_own on workouts
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists daily_insights_own on daily_insights;
create policy daily_insights_own on daily_insights
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Supabase assigns anonymous users the authenticated role as well. These tables are
-- reached by guests only through the Express API, which enforces the guest limits
-- and allows the profile and manual weigh-in fields needed by setup and training.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles', 'push_tokens', 'daily_metrics', 'raw_health_samples', 'workouts', 'daily_insights'
  ] loop
    execute format('drop policy if exists account_required on public.%I', table_name);
    execute format(
      'create policy account_required on public.%I as restrictive for all to authenticated
       using ((select auth.jwt()) ->> ''is_anonymous'' is distinct from ''true'')
       with check ((select auth.jwt()) ->> ''is_anonymous'' is distinct from ''true'')',
      table_name
    );
  end loop;
end
$$;

-- Public contact-form submissions (landing page). Written only by the backend (direct
-- DATABASE_URL connection, which bypasses RLS); no user_id. RLS is enabled with no policy
-- so the anon/authenticated Supabase API cannot read these messages.
-- Phase 4b: a record of each guest moved into an account (POST /account/merge-guest), so a retry
-- after a lost reply still gets the merged exercise ids and the guest's profile. Written and read
-- only by the backend (direct connection, bypasses RLS); deleted after 30 days by the daily
-- guest clean-up.
create table if not exists guest_merges (
  guest_id uuid primary key,
  account_id uuid not null references auth.users(id) on delete cascade,
  exercise_map jsonb not null default '{}'::jsonb,
  guest_profile jsonb not null default '{}'::jsonb,
  account_write_version integer not null default 0,
  guest_write_version integer not null default 0,
  created_at timestamptz not null default now()
);
alter table guest_merges enable row level security;

create table if not exists contact_messages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  message text not null,
  user_agent text,
  created_at timestamptz not null default now()
);
alter table contact_messages enable row level security;

-- ---------------------------------------------------------------------------
-- Gym tracking (gym-tracker merge, phase 1 — 2026-11-30)
--
-- Logged training lives in its own tables. The `workouts` table above stays what it is: workouts
-- imported from Apple Health. A logged session can later point at the Apple Health workout it
-- matches (training_sessions.health_workout_id), so the Watch's heart rate and calories attach to it.
--
-- Built-in rows (exercises, starter templates) have user_id NULL and a stable `slug`; the seed at
-- the bottom of this section upserts them on every `npm run migrate`. User rows have a user_id and
-- no slug. Units are kg only for now.
--
-- Rows that point at an exercise use DEFERRABLE INITIALLY DEFERRED foreign keys. Deleting an account
-- cascades from auth.users down several paths at once (custom exercises, and the templates/sessions/
-- PRs that use them); a plain FK is checked mid-cascade and fails if the exercise row happens to go
-- first. Deferred, it's checked at commit, when the whole cascade is done. It still blocks hard-
-- deleting an exercise that's in use — the app archives custom exercises instead.
--
-- RLS: enabled with NO policies on every table here, so the Supabase API (anon key in the app)
-- can't read or write them at all. Only the Express backend touches them — it connects as the
-- table owner and validates every write — the same way the contact_messages table works.
-- ---------------------------------------------------------------------------

create table if not exists exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  slug text unique,
  name text not null check (char_length(name) between 1 and 80),
  category text not null check (char_length(category) between 1 and 40),
  muscle text check (char_length(muscle) <= 40),
  equipment text check (char_length(equipment) <= 40),
  instructions text check (char_length(instructions) <= 1000),
  -- A custom exercise is archived, never hard-deleted, so past sessions and PRs keep their name.
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((user_id is null) = (slug is not null))
);
create index if not exists exercises_user_idx on exercises(user_id) where user_id is not null;
-- No two live custom exercises with the same name (case-insensitive) for one user.
create unique index if not exists exercises_user_name_uidx
  on exercises(user_id, lower(name)) where user_id is not null and not archived;

create table if not exists workout_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  slug text unique,
  name text not null check (char_length(name) between 1 and 60),
  -- 'strength' = exercises × sets × reps × kg; 'timed' = a session with just a length (kickboxing…).
  kind text not null default 'strength' check (kind in ('strength', 'timed')),
  activity text check (char_length(activity) <= 40),
  description text check (char_length(description) <= 200),
  default_duration_minutes integer check (default_duration_minutes between 1 and 1440),
  -- ISO weekdays (1 = Monday … 7 = Sunday) this template is planned for; drives Today's suggestion.
  weekdays smallint[] not null default '{}' check (weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((user_id is null) = (slug is not null))
);
create index if not exists workout_templates_user_idx on workout_templates(user_id) where user_id is not null;

create table if not exists template_exercises (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references workout_templates(id) on delete cascade,
  exercise_id uuid not null references exercises(id) deferrable initially deferred,
  position integer not null,
  sets smallint not null default 3 check (sets between 1 and 20),
  reps smallint not null default 10 check (reps between 0 and 1000),
  weight_kg numeric(6, 2) check (weight_kg >= 0 and weight_kg <= 1000),
  unique (template_id, position)
);
create index if not exists template_exercises_exercise_idx on template_exercises(exercise_id);

create table if not exists training_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('strength', 'timed')),
  name text not null check (char_length(name) between 1 and 60),
  activity text check (char_length(activity) <= 40),
  template_id uuid references workout_templates(id) on delete set null,
  started_at timestamptz not null,
  duration_seconds integer check (duration_seconds between 0 and 86400),
  notes text check (char_length(notes) <= 1000),
  -- How it was logged: 'one_tap' (template as-is), 'live' (Start + rest timer), 'manual' (form).
  source text not null default 'manual' check (source in ('manual', 'one_tap', 'live')),
  health_workout_id uuid unique references workouts(id) on delete set null,
  -- Optional id the app generates per logging attempt, so a double tap or a retry after a timeout
  -- returns the first session instead of saving the workout twice (NULLs never conflict).
  client_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- "is not null" spelled out: a CHECK on NULL counts as passed, so `duration_seconds > 0` alone
  -- would let a timed session without a length through.
  check (kind = 'strength' or (duration_seconds is not null and duration_seconds > 0)),
  unique (user_id, client_id)
);
create index if not exists training_sessions_user_started_idx on training_sessions(user_id, started_at desc);

create table if not exists session_exercises (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references training_sessions(id) on delete cascade,
  exercise_id uuid not null references exercises(id) deferrable initially deferred,
  position integer not null,
  notes text check (char_length(notes) <= 500),
  unique (session_id, position)
);
create index if not exists session_exercises_exercise_idx on session_exercises(exercise_id, session_id);

create table if not exists session_sets (
  id uuid primary key default gen_random_uuid(),
  session_exercise_id uuid not null references session_exercises(id) on delete cascade,
  set_number smallint not null check (set_number between 1 and 20),
  reps smallint not null check (reps between 0 and 1000),
  weight_kg numeric(6, 2) check (weight_kg >= 0 and weight_kg <= 1000),
  completed boolean not null default true,
  unique (session_exercise_id, set_number)
);

-- PRs entered by hand only. PRs from logged sessions are computed from session_sets, so editing
-- or deleting a session (e.g. a 1000 kg typo) fixes the PR list automatically.
create table if not exists personal_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null references exercises(id) deferrable initially deferred,
  weight_kg numeric(6, 2) not null check (weight_kg > 0 and weight_kg <= 1000),
  reps smallint not null default 1 check (reps between 1 and 100),
  achieved_on date not null,
  notes text check (char_length(notes) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists personal_records_user_exercise_idx on personal_records(user_id, exercise_id);
-- Older rows and app versions have no retry id. PostgreSQL allows multiple nulls in this index.
alter table personal_records add column if not exists client_id uuid;
create unique index if not exists personal_records_user_client_id_idx
  on personal_records(user_id, client_id);
create index if not exists personal_records_manual_page_idx
  on personal_records(user_id, exercise_id, achieved_on desc, id desc);

alter table exercises          enable row level security;
alter table workout_templates  enable row level security;
alter table template_exercises enable row level security;
alter table training_sessions  enable row level security;
alter table session_exercises  enable row level security;
alter table session_sets       enable row level security;
alter table personal_records   enable row level security;

-- Built-in exercise library (from GymTracker). Upserted on the slug, so editing a row here and
-- re-running the migration updates it in place; ids stay stable.
insert into exercises (slug, name, category, muscle, equipment, instructions) values
  ('bench-press', 'Bench Press', 'Chest', 'Chest', 'Barbell', 'Lie on the bench, set your shoulder blades, lower the bar to mid-chest, then press up while keeping your feet planted.'),
  ('incline-dumbbell-press', 'Incline Dumbbell Press', 'Chest', 'Chest', 'Dumbbell', 'Set the bench to a low incline, lower dumbbells under control, then press upward without flaring elbows too wide.'),
  ('cable-fly', 'Cable Fly', 'Chest', 'Chest', 'Cable', 'Stand between cables, keep a soft elbow bend, bring hands together in front of chest, and control the stretch.'),
  ('push-up', 'Push-Up', 'Chest', 'Chest', 'Bodyweight', null),
  ('deadlift', 'Deadlift', 'Back', 'Posterior Chain', 'Barbell', 'Brace, keep the bar close, push the floor away, and lock out with hips without leaning back.'),
  ('pull-up', 'Pull-Up', 'Back', 'Back', 'Bodyweight', 'Start from a dead hang, pull chest toward the bar, and lower under control.'),
  ('barbell-row', 'Barbell Row', 'Back', 'Back', 'Barbell', 'Hinge forward, brace, row the bar toward your lower ribs, and keep the torso steady.'),
  ('lat-pulldown', 'Lat Pulldown', 'Back', 'Back', 'Cable', null),
  ('squat', 'Squat', 'Legs', 'Quads', 'Barbell', 'Brace your core, sit between your hips, keep knees tracking over toes, and drive up through mid-foot.'),
  ('leg-press', 'Leg Press', 'Legs', 'Legs', 'Machine', 'Place feet firmly, lower under control, and press without locking knees aggressively.'),
  ('romanian-deadlift', 'Romanian Deadlift', 'Legs', 'Hamstrings', 'Barbell', 'Hinge at the hips, keep the bar close, maintain a neutral back, and feel the stretch in your hamstrings.'),
  ('overhead-press', 'Overhead Press', 'Shoulders', 'Shoulders', 'Barbell', 'Brace hard, press the bar overhead from shoulder height, and keep ribs down.'),
  ('lateral-raise', 'Lateral Raise', 'Shoulders', 'Shoulders', 'Dumbbell', 'Raise dumbbells out to the side with a slight elbow bend. Stop around shoulder height and avoid swinging.'),
  ('barbell-curl', 'Barbell Curl', 'Arms', 'Biceps', 'Barbell', 'Keep elbows near your sides, curl without swinging, and lower slowly.'),
  ('triceps-pushdown', 'Triceps Pushdown', 'Arms', 'Triceps', 'Cable', 'Keep elbows pinned, extend fully, and control the cable back up.'),
  ('overhead-triceps-extension', 'Overhead Triceps Extension', 'Arms', 'Triceps', 'Dumbbell', null),
  ('seated-cable-row', 'Seated Cable Row', 'Back', 'Back', 'Cable', null),
  ('hammer-curl', 'Hammer Curl', 'Arms', 'Biceps', 'Dumbbell', 'Curl with palms facing in, keep shoulders quiet, and control the negative.'),
  ('shoulder-press', 'Shoulder Press', 'Shoulders', 'Shoulders', 'Dumbbell', 'Brace your core, press overhead in a straight path, and finish with biceps near ears.'),
  ('rear-delt-fly', 'Rear Delt Fly', 'Shoulders', 'Rear Delts', 'Dumbbell', null),
  ('leg-curl', 'Leg Curl', 'Legs', 'Hamstrings', 'Machine', null),
  ('leg-extension', 'Leg Extension', 'Legs', 'Quads', 'Machine', null),
  ('calf-raise', 'Calf Raise', 'Legs', 'Calves', 'Machine', null),
  ('plank', 'Plank', 'Core', 'Core', 'Bodyweight', null),
  ('incline-press', 'Incline Press', 'Chest', 'Chest', 'Machine', null),
  ('face-pull', 'Face Pull', 'Back', 'Rear Delts', 'Cable', null),
  ('clean-and-jerk', 'Clean and Jerk', 'Olympic', 'Full Body', 'Barbell', null),
  ('snatch', 'Snatch', 'Olympic', 'Full Body', 'Barbell', null),
  ('thruster', 'Thruster', 'MetCon', 'Full Body', 'Barbell', null),
  ('burpee', 'Burpee', 'MetCon', 'Full Body', 'Bodyweight', null),
  ('box-jump', 'Box Jump', 'MetCon', 'Legs', 'Box', null),
  ('kettlebell-swing', 'Kettlebell Swing', 'Conditioning', 'Posterior Chain', 'Kettlebell', null),
  ('farmer-carry', 'Farmer Carry', 'Strongman', 'Grip', 'Dumbbell', null),
  ('sled-push', 'Sled Push', 'Conditioning', 'Legs', 'Sled', null)
on conflict (slug) do update set
  name = excluded.name,
  category = excluded.category,
  muscle = excluded.muscle,
  equipment = excluded.equipment,
  instructions = excluded.instructions,
  updated_at = now();

-- Starter templates. Users can log them directly or copy one into their own list to edit it.
insert into workout_templates (slug, name, description, position) values
  ('starter-chest-triceps', 'Chest + Triceps', 'Bench, chest work, triceps', 0),
  ('starter-back-biceps', 'Back + Biceps', 'Rows, pulldowns, curls', 1),
  ('starter-shoulders-arms', 'Shoulders + Arms', 'Delts, biceps, triceps', 2),
  ('starter-legs', 'Legs', 'Quads, hamstrings, calves', 3),
  ('starter-full-body', 'Full Body', 'Simple full body session', 4),
  ('starter-push', 'Push', 'Chest, shoulders, triceps', 5),
  ('starter-pull', 'Pull', 'Back and biceps', 6),
  ('starter-upper', 'Upper Body', 'Upper strength and pump', 7),
  ('starter-lower', 'Lower Body', 'Lower body basics', 8)
on conflict (slug) do update set
  name = excluded.name,
  description = excluded.description,
  position = excluded.position,
  updated_at = now();

-- Starter template contents: rebuilt on every run (nothing references these rows by id).
delete from template_exercises te
  using workout_templates t
  where te.template_id = t.id and t.user_id is null;
insert into template_exercises (template_id, exercise_id, position, sets, reps)
select t.id, e.id, v.position, v.sets, v.reps
from (values
  ('starter-chest-triceps', 'bench-press', 0, 3, 8),
  ('starter-chest-triceps', 'incline-dumbbell-press', 1, 3, 8),
  ('starter-chest-triceps', 'cable-fly', 2, 3, 8),
  ('starter-chest-triceps', 'push-up', 3, 3, 8),
  ('starter-chest-triceps', 'triceps-pushdown', 4, 3, 8),
  ('starter-chest-triceps', 'overhead-triceps-extension', 5, 3, 8),
  ('starter-back-biceps', 'lat-pulldown', 0, 3, 8),
  ('starter-back-biceps', 'barbell-row', 1, 3, 8),
  ('starter-back-biceps', 'seated-cable-row', 2, 3, 8),
  ('starter-back-biceps', 'pull-up', 3, 3, 8),
  ('starter-back-biceps', 'barbell-curl', 4, 3, 8),
  ('starter-back-biceps', 'hammer-curl', 5, 3, 8),
  ('starter-shoulders-arms', 'shoulder-press', 0, 3, 8),
  ('starter-shoulders-arms', 'lateral-raise', 1, 3, 8),
  ('starter-shoulders-arms', 'rear-delt-fly', 2, 3, 8),
  ('starter-shoulders-arms', 'barbell-curl', 3, 3, 8),
  ('starter-shoulders-arms', 'triceps-pushdown', 4, 3, 8),
  ('starter-shoulders-arms', 'hammer-curl', 5, 3, 8),
  ('starter-legs', 'squat', 0, 3, 8),
  ('starter-legs', 'leg-press', 1, 3, 8),
  ('starter-legs', 'romanian-deadlift', 2, 3, 8),
  ('starter-legs', 'leg-curl', 3, 3, 8),
  ('starter-legs', 'leg-extension', 4, 3, 8),
  ('starter-legs', 'calf-raise', 5, 3, 8),
  ('starter-full-body', 'squat', 0, 3, 8),
  ('starter-full-body', 'bench-press', 1, 3, 8),
  ('starter-full-body', 'barbell-row', 2, 3, 8),
  ('starter-full-body', 'shoulder-press', 3, 3, 8),
  ('starter-full-body', 'romanian-deadlift', 4, 3, 8),
  ('starter-full-body', 'plank', 5, 3, 30),
  ('starter-push', 'bench-press', 0, 3, 8),
  ('starter-push', 'incline-press', 1, 3, 8),
  ('starter-push', 'shoulder-press', 2, 3, 8),
  ('starter-push', 'lateral-raise', 3, 3, 8),
  ('starter-push', 'push-up', 4, 3, 8),
  ('starter-push', 'triceps-pushdown', 5, 3, 8),
  ('starter-pull', 'deadlift', 0, 3, 8),
  ('starter-pull', 'pull-up', 1, 3, 8),
  ('starter-pull', 'lat-pulldown', 2, 3, 8),
  ('starter-pull', 'barbell-row', 3, 3, 8),
  ('starter-pull', 'face-pull', 4, 3, 8),
  ('starter-pull', 'barbell-curl', 5, 3, 8),
  ('starter-upper', 'bench-press', 0, 3, 8),
  ('starter-upper', 'barbell-row', 1, 3, 8),
  ('starter-upper', 'shoulder-press', 2, 3, 8),
  ('starter-upper', 'lat-pulldown', 3, 3, 8),
  ('starter-upper', 'lateral-raise', 4, 3, 8),
  ('starter-upper', 'barbell-curl', 5, 3, 8),
  ('starter-upper', 'triceps-pushdown', 6, 3, 8),
  ('starter-lower', 'squat', 0, 3, 8),
  ('starter-lower', 'leg-press', 1, 3, 8),
  ('starter-lower', 'romanian-deadlift', 2, 3, 8),
  ('starter-lower', 'leg-curl', 3, 3, 8),
  ('starter-lower', 'leg-extension', 4, 3, 8),
  ('starter-lower', 'calf-raise', 5, 3, 8)
) as v(template_slug, exercise_slug, position, sets, reps)
join workout_templates t on t.slug = v.template_slug
join exercises e on e.slug = v.exercise_slug;
