-- ============================================================
-- Train Log — Supabase Schema
-- Run this entire file in the Supabase SQL Editor
-- ============================================================

-- TABLES

CREATE TABLE IF NOT EXISTS user_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users NOT NULL UNIQUE,
  weekly_goal integer DEFAULT 4,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workout_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users NOT NULL,
  date date NOT NULL,
  day_type text CHECK (day_type IN ('workout', 'active_rest', 'rest')) DEFAULT 'rest',
  duration_minutes integer,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  UNIQUE(user_id, date)
);

-- Saved workouts: a named routine. Its sessions are the workout_days linked via template_id;
-- structure, grey target reps and weights are derived from those sessions.
CREATE TABLE IF NOT EXISTS workout_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users NOT NULL,
  name text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE workout_days ADD COLUMN IF NOT EXISTS submitted boolean DEFAULT false;
-- Workout difficulty rated at the end: 1 Easy, 2 Moderate, 3 Hard, 4 Brutal (null = unrated)
ALTER TABLE workout_days ADD COLUMN IF NOT EXISTS difficulty smallint
  CHECK (difficulty BETWEEN 1 AND 4);
-- Active Rest was retired in favour of difficulty: existing active-rest days become Easy workouts
UPDATE workout_days SET day_type = 'workout', difficulty = COALESCE(difficulty, 1)
  WHERE day_type = 'active_rest';
-- Deleting a saved workout keeps its sessions; they just become unlinked.
ALTER TABLE workout_days ADD COLUMN IF NOT EXISTS template_id uuid
  REFERENCES workout_templates(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS workout_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_day_id uuid NOT NULL,
  user_id uuid REFERENCES auth.users NOT NULL,
  exercise_name text NOT NULL DEFAULT '',
  weight_kg integer,
  weight_type text DEFAULT 'single',   -- 'single' | 'double' | 'bodyweight' | 'vest'
  goal_reps integer,            -- (deprecated) target total reps
  display_order integer DEFAULT 0,
  complex_id uuid,              -- optional: when set, this exercise belongs to a workout_complex
  created_at timestamptz DEFAULT now(),
  CONSTRAINT fk_workout_day FOREIGN KEY (workout_day_id) REFERENCES workout_days(id) ON DELETE CASCADE
);

-- Complexes group multiple exercises that repeat together as a unit.
-- Each complex has a rounds multiplier applied to every exercise inside it.
CREATE TABLE IF NOT EXISTS workout_complexes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_day_id uuid NOT NULL,
  user_id uuid REFERENCES auth.users NOT NULL,
  rounds integer DEFAULT 1,
  display_order integer DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  CONSTRAINT fk_complex_day FOREIGN KEY (workout_day_id) REFERENCES workout_days(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS exercise_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_exercise_id uuid NOT NULL,
  user_id uuid REFERENCES auth.users NOT NULL,
  set_number integer NOT NULL DEFAULT 1,
  reps integer,
  duration_seconds integer,
  weight_kg integer,            -- optional per-set weight override; falls back to workout_exercises.weight_kg
  weight_type text,             -- optional per-set type override ('single'|'double'|'bodyweight'); falls back to workout_exercises.weight_type
  rounds integer DEFAULT 1,     -- # of rounds for this set entry; total reps = reps * rounds
  created_at timestamptz DEFAULT now(),
  CONSTRAINT fk_workout_exercise FOREIGN KEY (workout_exercise_id) REFERENCES workout_exercises(id) ON DELETE CASCADE
);

-- For existing databases, add the column if it doesn't already exist.
ALTER TABLE exercise_sets ADD COLUMN IF NOT EXISTS weight_kg integer;
-- Per-set weight_type ('single' | 'double' | 'bodyweight' | 'vest' | null = inherit from exercise)
ALTER TABLE exercise_sets ADD COLUMN IF NOT EXISTS weight_type text;

-- Older databases may still carry a CHECK limiting weight_type to ('single','double').
-- Drop it so 'bodyweight' and 'vest' are valid.
DO $$
DECLARE cname text;
BEGIN
  FOR cname IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'workout_exercises'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%weight_type%'
  LOOP
    EXECUTE format('ALTER TABLE workout_exercises DROP CONSTRAINT %I', cname);
  END LOOP;
END$$;
-- Per-set rounds multiplier (total reps in the set = reps * rounds). Defaults to 1.
ALTER TABLE exercise_sets ADD COLUMN IF NOT EXISTS rounds integer DEFAULT 1;
-- Complex membership: exercises can belong to a complex whose rounds multiply their reps.
ALTER TABLE workout_exercises ADD COLUMN IF NOT EXISTS complex_id uuid;
-- FK is added below via a DO block to be idempotent (RESET / re-run safe).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'fk_exercise_complex' AND table_name = 'workout_exercises'
  ) THEN
    ALTER TABLE workout_exercises
      ADD CONSTRAINT fk_exercise_complex
      FOREIGN KEY (complex_id) REFERENCES workout_complexes(id) ON DELETE CASCADE;
  END IF;
END$$;

-- For existing databases, rename goal_sets → goal_reps (semantics changed to track reps, not sets).
-- Existing numeric values are preserved as-is but their meaning is now "target reps" instead of "target sets".
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='workout_exercises' AND column_name='goal_sets'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='workout_exercises' AND column_name='goal_reps'
  ) THEN
    EXECUTE 'ALTER TABLE workout_exercises RENAME COLUMN goal_sets TO goal_reps';
  END IF;
END$$;

-- INDEXES (for query performance)

CREATE INDEX IF NOT EXISTS idx_workout_days_user_date
  ON workout_days(user_id, date);

CREATE INDEX IF NOT EXISTS idx_workout_exercises_day
  ON workout_exercises(workout_day_id);

CREATE INDEX IF NOT EXISTS idx_workout_exercises_user_name
  ON workout_exercises(user_id, exercise_name);

CREATE INDEX IF NOT EXISTS idx_exercise_sets_exercise
  ON exercise_sets(workout_exercise_id);

CREATE INDEX IF NOT EXISTS idx_workout_complexes_day
  ON workout_complexes(workout_day_id);

CREATE INDEX IF NOT EXISTS idx_workout_exercises_complex
  ON workout_exercises(complex_id);

CREATE INDEX IF NOT EXISTS idx_workout_days_template
  ON workout_days(template_id);

-- ROW LEVEL SECURITY

ALTER TABLE user_settings      ENABLE ROW LEVEL SECURITY;
ALTER TABLE workout_days       ENABLE ROW LEVEL SECURITY;
ALTER TABLE workout_exercises  ENABLE ROW LEVEL SECURITY;
ALTER TABLE exercise_sets      ENABLE ROW LEVEL SECURITY;
ALTER TABLE workout_complexes  ENABLE ROW LEVEL SECURITY;
ALTER TABLE workout_templates  ENABLE ROW LEVEL SECURITY;

-- workout_templates
DROP POLICY IF EXISTS "own templates" ON workout_templates;
CREATE POLICY "own templates" ON workout_templates
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- workout_complexes
DROP POLICY IF EXISTS "own complexes" ON workout_complexes;
CREATE POLICY "own complexes" ON workout_complexes
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- user_settings
DROP POLICY IF EXISTS "own settings" ON user_settings;
CREATE POLICY "own settings" ON user_settings
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- workout_days
DROP POLICY IF EXISTS "own days" ON workout_days;
CREATE POLICY "own days" ON workout_days
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- workout_exercises
DROP POLICY IF EXISTS "own exercises" ON workout_exercises;
CREATE POLICY "own exercises" ON workout_exercises
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- exercise_sets
DROP POLICY IF EXISTS "own sets" ON exercise_sets;
CREATE POLICY "own sets" ON exercise_sets
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- Muscle map (also in supabase-muscle-map.sql for existing databases)
CREATE TABLE IF NOT EXISTS exercise_muscles (
  user_id            uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name_key           text NOT NULL,
  primary_muscles    text[] NOT NULL DEFAULT '{}',
  secondary_muscles  text[] NOT NULL DEFAULT '{}',
  tertiary_muscles   text[] NOT NULL DEFAULT '{}',
  quaternary_muscles text[] NOT NULL DEFAULT '{}',
  not_counted        boolean NOT NULL DEFAULT false,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, name_key)
);
ALTER TABLE exercise_muscles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own exercise muscles" ON exercise_muscles;
CREATE POLICY "own exercise muscles" ON exercise_muscles
  FOR ALL TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

-- ── Auxiliary exercises, saved-workout structure, Suggest pool selection ───────
-- Exercises and complexes below the Log's "Auxiliary" line
ALTER TABLE workout_exercises ADD COLUMN IF NOT EXISTS is_auxiliary boolean NOT NULL DEFAULT false;
ALTER TABLE workout_complexes ADD COLUMN IF NOT EXISTS is_auxiliary boolean NOT NULL DEFAULT false;
-- What a saved workout consists of: { v, items: [{ kind, name, sets, aux } | { kind, aux, exercises }] }.
-- NULL for saved workouts created before this column: those derive it from their sessions.
ALTER TABLE workout_templates ADD COLUMN IF NOT EXISTS structure jsonb;
-- Exercise names left out of the Suggest pool (JSON array of names)
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS suggest_excluded jsonb;

-- ── Timed exercises ──────────────────────────────────────────────────────────
-- Planks, hangs and carries are logged in seconds (exercise_sets.duration_seconds)
-- instead of reps
ALTER TABLE workout_exercises ADD COLUMN IF NOT EXISTS is_timed boolean NOT NULL DEFAULT false;

-- ── Hardening (safe to run more than once) ────────────────────────────────────
-- Visitors who aren't signed in get no table access at all. Row-level security
-- already returns them nothing; this removes the permission itself.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
-- Signed-in users work with rows only (TRUNCATE would skip row-level security)
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM authenticated;

-- Policies look the signed-in user up once per query instead of once per row
ALTER POLICY "own settings"         ON user_settings     USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "own days"             ON workout_days      USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "own exercises"        ON workout_exercises USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "own sets"             ON exercise_sets     USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "own complexes"        ON workout_complexes USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "own templates"        ON workout_templates USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
ALTER POLICY "own exercise muscles" ON exercise_muscles  USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- Indexes for the links between tables
CREATE INDEX IF NOT EXISTS idx_workout_complexes_day     ON workout_complexes(workout_day_id);
CREATE INDEX IF NOT EXISTS idx_workout_exercises_complex ON workout_exercises(complex_id);
CREATE INDEX IF NOT EXISTS idx_exercise_sets_user        ON exercise_sets(user_id);
CREATE INDEX IF NOT EXISTS idx_workout_complexes_user    ON workout_complexes(user_id);
CREATE INDEX IF NOT EXISTS idx_workout_templates_user    ON workout_templates(user_id);
