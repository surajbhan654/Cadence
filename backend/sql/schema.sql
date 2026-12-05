-- =====================================================================
-- ORBIT MVP DATABASE SCHEMA
-- Focused tables: roles, permissions, role_permissions, shifts, users,
-- user_sessions.
--
-- This file creates ENUMs and TABLES only (PKs + CHECK/UNIQUE/NOT NULL).
-- Foreign keys live in alter.sql so the bootstrap order can be:
--     1) schema.sql  (tables)
--     2) seed.sql    (rows)
--     3) alter.sql   (FKs + indexes)
-- All statements are idempotent.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";


-- ---------------------------------------------------------------------
-- ENUMs
-- ---------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE role_name_enum AS ENUM ('super_admin', 'admin', 'qa', 'recorder');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE shift_name_enum AS ENUM ('morning', 'evening', 'night');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE device_type_enum AS ENUM ('mobile', 'web', 'tablet', 'desktop');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_status_enum AS ENUM ('draft', 'approved', 'rejected', 'archived');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_type_enum AS ENUM ('general', 'niche');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_priority AS ENUM ('P0', 'P1', 'P2', 'P3');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_environment AS ENUM ('office/outdoor', 'outdoor', 'office');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE assignment_status_enum AS ENUM (
        'assigned', 'in_progress', 'submitted', 'qa_review_pending',
        'completed', 'rejected', 'skipped', 'reassigned'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE recording_status_enum AS ENUM (
        'in_progress', 'pending_review', 'approved', 'rejected', 'rework_needed'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE feedback_category_enum AS ENUM (
        'accuracy', 'completeness', 'speed', 'guidelines'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE task_comment_kind AS ENUM (
        'comment', 'status_change', 'skip_requested', 'skip_approved',
        'skip_rejected', 'submitted', 'created', 'assigned'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ---------------------------------------------------------------------
-- roles
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS roles (
    role_id BIGSERIAL PRIMARY KEY,

    name        role_name_enum UNIQUE NOT NULL,
    description TEXT NOT NULL,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ---------------------------------------------------------------------
-- shifts
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shifts (
    shift_id BIGSERIAL PRIMARY KEY,

    name shift_name_enum UNIQUE NOT NULL,

    start_time TIME NOT NULL,
    end_time   TIME NOT NULL,

    description TEXT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_shift_time CHECK (start_time <> end_time)
);


-- ---------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    user_id BIGSERIAL PRIMARY KEY,

    email       VARCHAR(255) UNIQUE NOT NULL,
    name        VARCHAR(100) NOT NULL,
    labeller_id VARCHAR(50)  UNIQUE NOT NULL,

    role_id  BIGINT NOT NULL,
    shift_id BIGINT NOT NULL,

    -- bcrypt hash for email/password login. Nullable only for legacy rows
    -- created before this column existed; every user created going forward
    -- always gets one (admin sets it directly or generates a temp one).
    password_hash VARCHAR(255),
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,

    is_approved BOOLEAN NOT NULL DEFAULT FALSE,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_users_email CHECK (POSITION('@' IN email) > 1)
);


-- ---------------------------------------------------------------------
-- permissions  (managed by the app's permissions registry)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS permissions (
    permission_id BIGSERIAL PRIMARY KEY,

    code        VARCHAR(150) UNIQUE NOT NULL,
    description TEXT,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ---------------------------------------------------------------------
-- role_permissions
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_permissions (
    role_permission_id BIGSERIAL PRIMARY KEY,

    role_id       BIGINT NOT NULL,
    permission_id BIGINT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_role_permission UNIQUE (role_id, permission_id)
);


-- ---------------------------------------------------------------------
-- user_sessions
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_sessions (
    session_id BIGSERIAL PRIMARY KEY,

    user_id BIGINT NOT NULL,

    device_id   VARCHAR(100),
    device_type device_type_enum NOT NULL,

    hashed_refresh_token TEXT NOT NULL,

    expires_at TIMESTAMPTZ NOT NULL,
    last_login TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_session_expiry CHECK (expires_at > created_at)
);


-- ---------------------------------------------------------------------
-- task_categories
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_categories (
    task_category_id BIGSERIAL PRIMARY KEY,

    name        VARCHAR(100) UNIQUE NOT NULL,
    description TEXT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ---------------------------------------------------------------------
-- tasks
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
    task_id BIGSERIAL PRIMARY KEY,

    task_key    VARCHAR(50) UNIQUE NOT NULL,
    category_id BIGINT      NOT NULL,
    environment task_environment NOT NULL,
    priority    task_priority    NOT NULL DEFAULT 'P2',

    task_type   task_type_enum NOT NULL DEFAULT 'general',
    title       VARCHAR(500)   NOT NULL,
    description TEXT           NOT NULL,
    task_script TEXT,

    estimated_time_minutes INTEGER NOT NULL,

    source_sheet_name VARCHAR(255),
    source_row_id     VARCHAR(100),

    replicated_from BIGINT,

    status    task_status_enum NOT NULL DEFAULT 'draft',
    is_active BOOLEAN          NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_tasks_estimated_time
        CHECK (estimated_time_minutes BETWEEN 2 AND 15)
);


-- ---------------------------------------------------------------------
-- recorder_assignments
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recorder_assignments (
    recorder_assignment_id BIGSERIAL PRIMARY KEY,

    task_id        BIGINT NOT NULL,
    recorder_id    BIGINT NOT NULL,
    assigned_by    BIGINT NOT NULL,
    assigned_date  DATE   NOT NULL DEFAULT CURRENT_DATE,
    shift_id       BIGINT NOT NULL,

    status assignment_status_enum NOT NULL DEFAULT 'assigned',

    completed_at        TIMESTAMPTZ,
    skipped_reason      TEXT,
    reassigned_from_id  BIGINT,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_completed_at
        CHECK (completed_at IS NULL OR completed_at >= created_at)
);


-- ---------------------------------------------------------------------
-- recording_logs
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recording_logs (
    recording_log_id BIGSERIAL PRIMARY KEY,

    assignment_id BIGINT UNIQUE NOT NULL,
    recorder_id   BIGINT        NOT NULL,
    -- The QA reviewer the recorder picked when sending this for review -
    -- also what scopes a plain "qa" role user's pending queue to their own.
    assigned_qa_id BIGINT,

    status recording_status_enum NOT NULL DEFAULT 'pending_review',

    -- Set the moment the recorder hits "Start" (see POST /recordings/start);
    -- ended_at + actual_time_minutes are filled in once the recording is
    -- submitted for review, so actual_time_minutes reflects a real elapsed
    -- duration rather than a hand-typed guess.
    started_at   TIMESTAMPTZ,
    ended_at     TIMESTAMPTZ,
    actual_time_minutes INTEGER,

    comment      TEXT,
    recorded_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_recording_actual_time
        CHECK (actual_time_minutes IS NULL OR actual_time_minutes >= 0)
);


-- ---------------------------------------------------------------------
-- task_replications
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_replications (
    task_replication_id BIGSERIAL PRIMARY KEY,

    original_task_id BIGINT NOT NULL,
    recording_log_id BIGINT NOT NULL,

    environment_type       task_environment NOT NULL,
    environment_identifier VARCHAR(255)     NOT NULL,

    replicated_by BIGINT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_task_replication_environment
        UNIQUE (recording_log_id, environment_identifier)
);


-- ---------------------------------------------------------------------
-- task_comments
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_comments (
    id        BIGSERIAL PRIMARY KEY,
    task_id   BIGINT NOT NULL,
    author_id BIGINT NOT NULL,

    kind        task_comment_kind NOT NULL,
    body        TEXT,
    status_from task_status_enum,
    status_to   task_status_enum,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ---------------------------------------------------------------------
-- qa_feedback
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS qa_feedback (
    qa_feedback_id BIGSERIAL PRIMARY KEY,

    recording_log_id BIGINT NOT NULL,
    qa_user_id       BIGINT NOT NULL,

    pass_rate           INTEGER NOT NULL,
    feedback_text       TEXT    NOT NULL,
    is_rework_required  BOOLEAN NOT NULL DEFAULT FALSE,
    feedback_category   feedback_category_enum NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_qa_feedback_pass_rate
        CHECK (pass_rate BETWEEN 0 AND 100)
);


-- ---------------------------------------------------------------------
-- Task taxonomy (PRD-EAI-2026-V2): every value a generated task is built
-- from - collection types, agents, domains, rooms, objects, operational
-- focus, skills, and the diversity/environment parameter values.
--
-- One generic table keyed by `kind` rather than a table per kind, so a new
-- kind (or a new parameter) is a registry entry in app/core/taxonomy.py,
-- not a schema change, and one admin screen can manage all of them. The
-- allowed `kind` values are enforced by chk_taxonomy_items_kind in
-- alter.sql (kept there so the list can be extended with a drop/re-add).
--
-- Rows are never hard-deleted - is_active=FALSE instead - so the
-- idempotent seed in taxonomy_seed.sql can never resurrect something an
-- admin removed.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS taxonomy_items (
    item_id BIGSERIAL PRIMARY KEY,

    kind        VARCHAR(40)  NOT NULL,
    code        VARCHAR(80)  NOT NULL,
    name        VARCHAR(120) NOT NULL,
    description TEXT         NOT NULL DEFAULT '',
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    -- Kind-specific extras, e.g. a domain's task-key prefix
    -- ({"key_prefix": "RES"}) or a lighting level's lux range.
    meta        JSONB        NOT NULL DEFAULT '{}'::jsonb,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_taxonomy_items_kind_code UNIQUE (kind, code)
);

-- Many-to-many relationships between taxonomy items. `relation` fixes
-- which kinds sit on each side (see app/core/taxonomy.py RELATIONS):
--   collection_agent  collection_type -> agent_type   (row = allowed pair;
--                                                      meta.method = how)
--   domain_room       domain          -> room
--   room_object       room            -> object
--   domain_focus      domain          -> operational_focus
--   object_focus      object          -> operational_focus
CREATE TABLE IF NOT EXISTS taxonomy_links (
    link_id BIGSERIAL PRIMARY KEY,

    relation  VARCHAR(40) NOT NULL,
    parent_id BIGINT      NOT NULL,
    child_id  BIGINT      NOT NULL,
    meta      JSONB       NOT NULL DEFAULT '{}'::jsonb,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_taxonomy_links UNIQUE (relation, parent_id, child_id)
);

-- Which parameter kinds (gender, lighting, ...) apply to a task. A kind
-- applies when the task's agent_type OR any of its collection_types is
-- listed here - e.g. demographics apply to agent "human" and also to
-- collection "human_guided" (the human teleoperator's profile).
CREATE TABLE IF NOT EXISTS taxonomy_applicability (
    applicability_id BIGSERIAL PRIMARY KEY,

    kind      VARCHAR(40) NOT NULL,
    target_id BIGINT      NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_taxonomy_applicability UNIQUE (kind, target_id)
);

-- Skills a recorder needs for a given collection_type + agent_type pair.
-- A task's required skills = union over its selected collection types.
CREATE TABLE IF NOT EXISTS skill_requirements (
    skill_requirement_id BIGSERIAL PRIMARY KEY,

    collection_type_id BIGINT NOT NULL,
    agent_type_id      BIGINT NOT NULL,
    skill_id           BIGINT NOT NULL,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT,
    updated_by BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_skill_requirements UNIQUE (collection_type_id, agent_type_id, skill_id)
);

-- Skills/badges held by a user (recorder), granted by an admin.
CREATE TABLE IF NOT EXISTS user_skills (
    user_skill_id BIGSERIAL PRIMARY KEY,

    user_id  BIGINT NOT NULL,
    skill_id BIGINT NOT NULL,
    notes    TEXT,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_by BIGINT NOT NULL,
    updated_by BIGINT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT uq_user_skills UNIQUE (user_id, skill_id)
);

-- Earlier attempts at a recording that QA sent back for rework. The live
-- attempt stays the recording_logs row (one per assignment); when QA asks
-- for rework the finished attempt is copied here with its feedback, and the
-- row starts over (new timer, duration, comment) for the resubmission.
CREATE TABLE IF NOT EXISTS recording_attempts (
    attempt_id          BIGSERIAL PRIMARY KEY,
    recording_log_id    BIGINT NOT NULL REFERENCES recording_logs(recording_log_id) ON DELETE CASCADE,
    attempt_no          INTEGER NOT NULL,
    started_at          TIMESTAMPTZ,
    ended_at            TIMESTAMPTZ,
    actual_time_minutes INTEGER,
    comment             TEXT,
    assigned_qa_id      BIGINT,
    outcome             VARCHAR(20) NOT NULL,
    qa_feedback_id      BIGINT REFERENCES qa_feedback(qa_feedback_id) ON DELETE SET NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_recording_attempt UNIQUE (recording_log_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_recording_attempts_log ON recording_attempts (recording_log_id);

-- Bug / query reports sent from the "Report an issue" button; admins handle
-- them on the Reports page (open -> in_progress -> resolved).
CREATE TABLE IF NOT EXISTS issue_reports (
    report_id   BIGSERIAL PRIMARY KEY,
    kind        VARCHAR(10)  NOT NULL CHECK (kind IN ('bug', 'query')),
    title       VARCHAR(200) NOT NULL,
    description TEXT         NOT NULL,
    page        VARCHAR(300),
    user_agent  VARCHAR(400),
    status      VARCHAR(15)  NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
    admin_note  TEXT,
    reported_by BIGINT NOT NULL REFERENCES users(user_id),
    handled_by  BIGINT REFERENCES users(user_id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_issue_reports_status ON issue_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_issue_reports_reporter ON issue_reports (reported_by);

-- Profile picture: one small, already-compressed image per user (the
-- browser crops + resizes to ~160px WebP before uploading). users.
-- avatar_version changes on every upload so clients cache it forever.
CREATE TABLE IF NOT EXISTS user_avatars (
    user_id    BIGINT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    mime       VARCHAR(30) NOT NULL,
    data       BYTEA       NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Platform-wide settings editable at runtime (JSON value per key), e.g.
-- task.estimated_time_minutes = {"min": 2, "max": 15} - super_admin only.
CREATE TABLE IF NOT EXISTS app_settings (
    key   VARCHAR(80) PRIMARY KEY,
    value JSONB       NOT NULL,

    updated_by BIGINT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- ---------------------------------------------------------------------
-- Task v2 (PRD-EAI-2026-V2). The single-valued taxonomy references
-- (agent, domain, room, focus) are columns on `tasks` - added in
-- alter.sql so existing installs pick them up. Everything multi-valued or
-- optional lives here, one row per (task, kind, item):
--   collection_type  1..n per task
--   object           0..n
--   skill            required operator skills (derived + manual extras,
--                    snapshotted when the task is saved)
--   gender, handedness, age_group, lighting, obstacle_density,
--   surface_friction - 0..1 each, only where applicable
-- One table + one index covers filtering on any of them.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS task_attributes (
    task_id BIGINT      NOT NULL,
    kind    VARCHAR(40) NOT NULL,
    item_id BIGINT      NOT NULL,

    CONSTRAINT pk_task_attributes PRIMARY KEY (task_id, kind, item_id)
);

-- Per-prefix counters for task keys (TSK-RES-001, TSK-IND-001, ...).
-- Incremented with a single atomic upsert, so concurrent creates can
-- never hand out the same number.
CREATE TABLE IF NOT EXISTS task_key_counters (
    prefix     VARCHAR(10) PRIMARY KEY,
    last_value BIGINT      NOT NULL DEFAULT 0
);


-- =====================================================================
-- END schema.sql
-- =====================================================================
