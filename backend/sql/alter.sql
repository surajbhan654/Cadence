-- =====================================================================
-- ALTER: add all FOREIGN KEYS and INDEXES.
-- Runs LAST so that seed.sql has already populated the rows the FKs
-- reference. Every statement is idempotent.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Forward migrations (existing installs only — schema.sql's CREATE TABLE
-- IF NOT EXISTS won't add columns to a table that already exists).
-- ---------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE recording_logs ADD COLUMN IF NOT EXISTS assigned_qa_id BIGINT;

-- Recording sessions now track real start/end timestamps (see POST
-- /recordings/start) instead of relying only on a hand-typed total -
-- actual_time_minutes is computed from these once the recording is
-- submitted, so it has to become nullable (unknown until then).
ALTER TABLE recording_logs ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
ALTER TABLE recording_logs ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ;
ALTER TABLE recording_logs ALTER COLUMN actual_time_minutes DROP NOT NULL;
ALTER TABLE recording_logs DROP CONSTRAINT IF EXISTS chk_recording_actual_time;
ALTER TABLE recording_logs ADD CONSTRAINT chk_recording_actual_time
    CHECK (actual_time_minutes IS NULL OR actual_time_minutes >= 0);
ALTER TYPE recording_status_enum ADD VALUE IF NOT EXISTS 'in_progress';

-- Superseded by the dynamic permissions/role_permissions tables below -
-- these were never read anywhere in the app.
ALTER TABLE roles DROP COLUMN IF EXISTS can_assign_tasks;
ALTER TABLE roles DROP COLUMN IF EXISTS can_create_tasks;
ALTER TABLE roles DROP COLUMN IF EXISTS can_review_quality;
ALTER TABLE roles DROP COLUMN IF EXISTS can_manage_users;
ALTER TABLE roles DROP COLUMN IF EXISTS can_view_reports;

-- One-time default-permission correction (see app/core/permissions.py
-- DEFAULT_ROLE_PERMISSIONS): admin no longer defaults to
-- my_assignments.view, recorder no longer defaults to
-- task_categories.list. DEFAULT_ROLE_PERMISSIONS only seeds a role when
-- it currently has zero active role_permissions rows (first boot only),
-- so an already-bootstrapped install needs this explicit deactivation to
-- actually pick up the new defaults - a fresh install never had these
-- rows in the first place, so this is a harmless no-op there. Deactivates
-- (not deletes) exactly these two role/permission pairs, the same way
-- the Roles screen itself revokes a permission - never touches any other
-- permission an admin may have customized, and is safe to re-run.
UPDATE role_permissions rp
SET is_active = FALSE, updated_at = NOW()
FROM roles r, permissions p
WHERE rp.role_id = r.role_id
  AND rp.permission_id = p.permission_id
  AND r.name = 'admin'
  AND p.code = 'my_assignments.view'
  AND rp.is_active = TRUE;

-- (The matching recorder / task_categories.list deactivation was removed:
-- recorders create their own tasks now and need the category list.)


-- ---------------------------------------------------------------------
-- Domain FKs
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ALTER TABLE users ADD CONSTRAINT fk_users_role
        FOREIGN KEY (role_id) REFERENCES roles(role_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE users ADD CONSTRAINT fk_users_shift
        FOREIGN KEY (shift_id) REFERENCES shifts(shift_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE role_permissions ADD CONSTRAINT fk_role_permissions_role
        FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE role_permissions ADD CONSTRAINT fk_role_permissions_permission
        FOREIGN KEY (permission_id) REFERENCES permissions(permission_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE user_sessions ADD CONSTRAINT fk_user_sessions_user
        FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ---------------------------------------------------------------------
-- Audit FKs (created_by / updated_by -> users.user_id)
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ALTER TABLE roles ADD CONSTRAINT fk_roles_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE roles ADD CONSTRAINT fk_roles_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE shifts ADD CONSTRAINT fk_shifts_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE shifts ADD CONSTRAINT fk_shifts_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE users ADD CONSTRAINT fk_users_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE users ADD CONSTRAINT fk_users_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE permissions ADD CONSTRAINT fk_permissions_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE permissions ADD CONSTRAINT fk_permissions_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE role_permissions ADD CONSTRAINT fk_role_permissions_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE role_permissions ADD CONSTRAINT fk_role_permissions_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ---------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_users_role_id     ON users(role_id);
CREATE INDEX IF NOT EXISTS idx_users_shift_id    ON users(shift_id);
CREATE INDEX IF NOT EXISTS idx_users_is_active   ON users(is_active);
CREATE INDEX IF NOT EXISTS idx_users_is_approved ON users(is_approved);
CREATE INDEX IF NOT EXISTS idx_users_created_at  ON users(created_at);

CREATE INDEX IF NOT EXISTS idx_permissions_is_active ON permissions(is_active);
CREATE INDEX IF NOT EXISTS idx_permissions_code      ON permissions(code);

CREATE INDEX IF NOT EXISTS idx_role_permissions_role_id       ON role_permissions(role_id);
CREATE INDEX IF NOT EXISTS idx_role_permissions_permission_id ON role_permissions(permission_id);
CREATE INDEX IF NOT EXISTS idx_role_permissions_is_active     ON role_permissions(is_active);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id    ON user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_device_id  ON user_sessions(device_id);
CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_user_sessions_last_login ON user_sessions(last_login);


-- ---------------------------------------------------------------------
-- Domain FKs for the new tables
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_category
        FOREIGN KEY (category_id) REFERENCES task_categories(task_category_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_replicated_from
        FOREIGN KEY (replicated_from) REFERENCES tasks(task_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_task
        FOREIGN KEY (task_id) REFERENCES tasks(task_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_recorder
        FOREIGN KEY (recorder_id) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_assigned_by
        FOREIGN KEY (assigned_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_shift
        FOREIGN KEY (shift_id) REFERENCES shifts(shift_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_reassigned
        FOREIGN KEY (reassigned_from_id) REFERENCES recorder_assignments(recorder_assignment_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recording_logs ADD CONSTRAINT fk_recording_logs_assignment
        FOREIGN KEY (assignment_id) REFERENCES recorder_assignments(recorder_assignment_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recording_logs ADD CONSTRAINT fk_recording_logs_recorder
        FOREIGN KEY (recorder_id) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recording_logs ADD CONSTRAINT fk_recording_logs_assigned_qa
        FOREIGN KEY (assigned_qa_id) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_replications ADD CONSTRAINT fk_replications_original_task
        FOREIGN KEY (original_task_id) REFERENCES tasks(task_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_replications ADD CONSTRAINT fk_replications_recording_log
        FOREIGN KEY (recording_log_id) REFERENCES recording_logs(recording_log_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_replications ADD CONSTRAINT fk_replications_replicated_by
        FOREIGN KEY (replicated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_comments ADD CONSTRAINT fk_task_comments_task
        FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_comments ADD CONSTRAINT fk_task_comments_author
        FOREIGN KEY (author_id) REFERENCES users(user_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE qa_feedback ADD CONSTRAINT fk_qa_feedback_recording_log
        FOREIGN KEY (recording_log_id) REFERENCES recording_logs(recording_log_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE qa_feedback ADD CONSTRAINT fk_qa_feedback_qa_user
        FOREIGN KEY (qa_user_id) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ---------------------------------------------------------------------
-- Audit FKs for new tables
-- ---------------------------------------------------------------------
DO $$ BEGIN
    ALTER TABLE task_categories ADD CONSTRAINT fk_task_categories_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_categories ADD CONSTRAINT fk_task_categories_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recorder_assignments ADD CONSTRAINT fk_assignments_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recording_logs ADD CONSTRAINT fk_recording_logs_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE recording_logs ADD CONSTRAINT fk_recording_logs_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_replications ADD CONSTRAINT fk_replications_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE task_replications ADD CONSTRAINT fk_replications_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE qa_feedback ADD CONSTRAINT fk_qa_feedback_created_by
        FOREIGN KEY (created_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE qa_feedback ADD CONSTRAINT fk_qa_feedback_updated_by
        FOREIGN KEY (updated_by) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ---------------------------------------------------------------------
-- Indexes for new tables
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_task_categories_is_active ON task_categories(is_active);

CREATE INDEX IF NOT EXISTS idx_tasks_category_id  ON tasks(category_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status       ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_task_type    ON tasks(task_type);
CREATE INDEX IF NOT EXISTS idx_tasks_is_active    ON tasks(is_active);
CREATE INDEX IF NOT EXISTS idx_tasks_created_at   ON tasks(created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_priority     ON tasks(priority);

CREATE INDEX IF NOT EXISTS idx_assignments_task_id            ON recorder_assignments(task_id);
CREATE INDEX IF NOT EXISTS idx_assignments_recorder_id        ON recorder_assignments(recorder_id);
CREATE INDEX IF NOT EXISTS idx_assignments_assigned_by        ON recorder_assignments(assigned_by);
CREATE INDEX IF NOT EXISTS idx_assignments_assigned_date      ON recorder_assignments(assigned_date);
CREATE INDEX IF NOT EXISTS idx_assignments_shift_id           ON recorder_assignments(shift_id);
CREATE INDEX IF NOT EXISTS idx_assignments_status             ON recorder_assignments(status);
CREATE INDEX IF NOT EXISTS idx_assignments_completed_at       ON recorder_assignments(completed_at);
CREATE INDEX IF NOT EXISTS idx_assignments_is_active          ON recorder_assignments(is_active);
CREATE INDEX IF NOT EXISTS idx_assignments_reassigned_from_id ON recorder_assignments(reassigned_from_id);

CREATE INDEX IF NOT EXISTS idx_recording_logs_assignment_id ON recording_logs(assignment_id);
CREATE INDEX IF NOT EXISTS idx_recording_logs_recorder_id   ON recording_logs(recorder_id);
CREATE INDEX IF NOT EXISTS idx_recording_logs_assigned_qa_id ON recording_logs(assigned_qa_id);
CREATE INDEX IF NOT EXISTS idx_recording_logs_status        ON recording_logs(status);
CREATE INDEX IF NOT EXISTS idx_recording_logs_recorded_at   ON recording_logs(recorded_at);
CREATE INDEX IF NOT EXISTS idx_recording_logs_is_active     ON recording_logs(is_active);

CREATE INDEX IF NOT EXISTS idx_task_replications_original_task_id ON task_replications(original_task_id);
CREATE INDEX IF NOT EXISTS idx_task_replications_recording_log_id ON task_replications(recording_log_id);
CREATE INDEX IF NOT EXISTS idx_task_replications_replicated_by    ON task_replications(replicated_by);
CREATE INDEX IF NOT EXISTS idx_task_replications_environment_type ON task_replications(environment_type);
CREATE INDEX IF NOT EXISTS idx_task_replications_is_active        ON task_replications(is_active);

CREATE INDEX IF NOT EXISTS idx_task_comments_task_id ON task_comments(task_id);
CREATE INDEX IF NOT EXISTS idx_task_comments_author_id ON task_comments(author_id);

CREATE INDEX IF NOT EXISTS idx_qa_feedback_recording_log_id  ON qa_feedback(recording_log_id);
CREATE INDEX IF NOT EXISTS idx_qa_feedback_qa_user_id        ON qa_feedback(qa_user_id);
CREATE INDEX IF NOT EXISTS idx_qa_feedback_feedback_category ON qa_feedback(feedback_category);
CREATE INDEX IF NOT EXISTS idx_qa_feedback_is_rework_required ON qa_feedback(is_rework_required);
CREATE INDEX IF NOT EXISTS idx_qa_feedback_is_active         ON qa_feedback(is_active);

-- One recorder cannot be assigned the same task on the same day twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_assignment_per_day
    ON recorder_assignments (task_id, recorder_id, assigned_date);


-- ---------------------------------------------------------------------
-- Task taxonomy (see schema.sql). The kind/relation lists below mirror
-- app/core/taxonomy.py KINDS / RELATIONS - drop + re-add so extending
-- either list is just an edit here.
-- ---------------------------------------------------------------------
ALTER TABLE taxonomy_items DROP CONSTRAINT IF EXISTS chk_taxonomy_items_kind;
ALTER TABLE taxonomy_items ADD CONSTRAINT chk_taxonomy_items_kind CHECK (kind IN (
    'collection_type', 'agent_type', 'domain', 'room', 'object', 'operational_focus', 'skill',
    'gender', 'handedness', 'age_group', 'lighting', 'obstacle_density', 'surface_friction'
));

ALTER TABLE taxonomy_links DROP CONSTRAINT IF EXISTS chk_taxonomy_links_relation;
ALTER TABLE taxonomy_links ADD CONSTRAINT chk_taxonomy_links_relation CHECK (relation IN (
    'collection_agent', 'domain_room', 'room_object', 'domain_focus', 'object_focus'
));

DO $$ BEGIN
    ALTER TABLE taxonomy_links ADD CONSTRAINT fk_taxonomy_links_parent
        FOREIGN KEY (parent_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE taxonomy_links ADD CONSTRAINT fk_taxonomy_links_child
        FOREIGN KEY (child_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE taxonomy_applicability ADD CONSTRAINT fk_taxonomy_applicability_target
        FOREIGN KEY (target_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE skill_requirements ADD CONSTRAINT fk_skill_requirements_collection
        FOREIGN KEY (collection_type_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE skill_requirements ADD CONSTRAINT fk_skill_requirements_agent
        FOREIGN KEY (agent_type_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE skill_requirements ADD CONSTRAINT fk_skill_requirements_skill
        FOREIGN KEY (skill_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE user_skills ADD CONSTRAINT fk_user_skills_user
        FOREIGN KEY (user_id) REFERENCES users(user_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE user_skills ADD CONSTRAINT fk_user_skills_skill
        FOREIGN KEY (skill_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_taxonomy_items_kind       ON taxonomy_items(kind, sort_order);
CREATE INDEX IF NOT EXISTS idx_taxonomy_links_child      ON taxonomy_links(relation, child_id);
CREATE INDEX IF NOT EXISTS idx_user_skills_skill_id      ON user_skills(skill_id);


-- ---------------------------------------------------------------------
-- Task v2 (PRD-EAI-2026-V2): taxonomy-based task spec.
-- ---------------------------------------------------------------------
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS agent_type_id        BIGINT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS domain_id            BIGINT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS room_id              BIGINT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS operational_focus_id BIGINT;
-- How the task was created: manual form, sheet import, or AI generation.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS generation_source VARCHAR(10) NOT NULL DEFAULT 'manual';
-- Groups the rows of one sheet import / AI generation run.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS generation_batch_id UUID;
-- Free-form manifest extras (e.g. tool_used, target lux, operator height).
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS specs JSONB NOT NULL DEFAULT '{}'::jsonb;
-- Internal marker for rows the backfill below is converting; cleared as
-- soon as they're complete. Not exposed anywhere.
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_legacy BOOLEAN NOT NULL DEFAULT FALSE;

-- Superseded by domain/room (environment) and dropped from the API
-- (task_type). Kept, now optional, so no existing data is lost.
ALTER TABLE tasks ALTER COLUMN environment DROP NOT NULL;

-- The 2-15 minute range is now a runtime setting (app_settings
-- task.estimated_time_minutes, super_admin only) enforced by the API;
-- the DB just guards against nonsense.
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS chk_tasks_estimated_time;
ALTER TABLE tasks ADD CONSTRAINT chk_tasks_estimated_time
    CHECK (estimated_time_minutes BETWEEN 1 AND 480);

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS chk_tasks_generation_source;
ALTER TABLE tasks ADD CONSTRAINT chk_tasks_generation_source
    CHECK (generation_source IN ('manual', 'sheet', 'ai'));

DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_agent_type
        FOREIGN KEY (agent_type_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_domain
        FOREIGN KEY (domain_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_room
        FOREIGN KEY (room_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE tasks ADD CONSTRAINT fk_tasks_operational_focus
        FOREIGN KEY (operational_focus_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE task_attributes ADD CONSTRAINT fk_task_attributes_task
        FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE task_attributes ADD CONSTRAINT fk_task_attributes_item
        FOREIGN KEY (item_id) REFERENCES taxonomy_items(item_id);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_tasks_agent_type_id   ON tasks(agent_type_id);
CREATE INDEX IF NOT EXISTS idx_tasks_domain_id       ON tasks(domain_id);
CREATE INDEX IF NOT EXISTS idx_tasks_room_id         ON tasks(room_id);
CREATE INDEX IF NOT EXISTS idx_tasks_focus_id        ON tasks(operational_focus_id);
CREATE INDEX IF NOT EXISTS idx_tasks_generation      ON tasks(generation_source);
CREATE INDEX IF NOT EXISTS idx_tasks_batch_id        ON tasks(generation_batch_id);
-- The main list: active root tasks, newest first.
CREATE INDEX IF NOT EXISTS idx_tasks_list_roots
    ON tasks(created_at DESC) WHERE replicated_from IS NULL AND is_active;
-- Replicated copies by their parent (child counts, copies total, family).
CREATE INDEX IF NOT EXISTS idx_tasks_replicated_from
    ON tasks(replicated_from) WHERE replicated_from IS NOT NULL;
-- "tasks having item X" filters (any kind) + reverse lookups.
CREATE INDEX IF NOT EXISTS idx_task_attributes_item  ON task_attributes(item_id, task_id);

-- Backfill: every pre-v2 task (no agent yet) becomes a Human / Egocentric
-- task in the domain + room its category best maps to; categories an
-- admin added later fall back on the old environment. Idempotent - only
-- touches rows that haven't been migrated, and also catches the demo
-- tasks dev_seed.sql inserts on a fresh install.
WITH cat_map(category, domain_code, room_code) AS (VALUES
    ('cleaning', 'commercial', 'office_space'),
    ('home_spaces', 'residential', 'living_room'),
    ('kitchen_and_food', 'residential', 'kitchen'),
    ('laundry_and_fabric', 'residential', 'bedroom'),
    ('office_and_workspace', 'commercial', 'office_space'),
    ('pet_care', 'residential', 'living_room'),
    ('manufacturing', 'industrial', 'assembly_line'),
    ('repair_services', 'residential', 'garage'),
    ('garden_and_outdoor', 'residential', 'garage'),
    ('home_maintenance', 'residential', 'garage'),
    ('tool_and_workshop', 'residential', 'garage'),
    ('vehicle_and_garage', 'residential', 'garage'),
    ('retail_operations', 'commercial', 'retail_store'),
    ('safety_and_security', 'commercial', 'office_space'),
    ('shopping_retail_customer', 'commercial', 'retail_store'),
    ('commercial_cleaning', 'commercial', 'office_space'),
    ('event_services', 'commercial', 'office_space'),
    ('first_aid_medical_tasks', 'commercial', 'hospital'),
    ('fitness_and_recreation_tasks', 'commercial', 'office_space'),
    ('general_manipulation', 'residential', 'living_room'),
    ('hospitality', 'commercial', 'restaurant'),
    ('logistics_and_delivery', 'industrial', 'logistics_depot'),
    ('construction', 'industrial', 'warehouse'),
    ('printing_and_publishing', 'commercial', 'office_space'),
    ('industrial_and_warehouse', 'industrial', 'warehouse'),
    ('automotive', 'residential', 'garage'),
    ('commercial_food_services', 'commercial', 'restaurant'),
    ('healthcare', 'commercial', 'hospital'),
    ('landscaping', 'residential', 'garage'),
    ('crafts_and_technical_hobbies', 'residential', 'living_room'),
    ('hospital_operations_non_clinical', 'commercial', 'hospital'),
    ('elder_care_support', 'residential', 'bedroom'),
    ('childcare_daycare_operations', 'commercial', 'office_space'),
    ('mailroom_office_logistics', 'commercial', 'office_space'),
    ('hotel_operations_back_of_house', 'commercial', 'restaurant'),
    ('classroom_at_school', 'commercial', 'office_space')
),
resolved AS (
    SELECT t.task_id,
           COALESCE(m.domain_code, CASE WHEN t.environment = 'outdoor' THEN 'residential' ELSE 'commercial' END) AS domain_code,
           COALESCE(m.room_code,   CASE WHEN t.environment = 'outdoor' THEN 'garage'      ELSE 'office_space' END) AS room_code
    FROM tasks t
    JOIN task_categories c ON c.task_category_id = t.category_id
    LEFT JOIN cat_map m ON m.category = c.name
    WHERE t.agent_type_id IS NULL
)
UPDATE tasks t
SET agent_type_id     = (SELECT item_id FROM taxonomy_items WHERE kind = 'agent_type' AND code = 'human'),
    domain_id         = d.item_id,
    room_id           = r.item_id,
    is_legacy         = TRUE,
    generation_source = CASE WHEN t.source_sheet_name IS NOT NULL THEN 'sheet' ELSE 'manual' END
FROM resolved res
JOIN taxonomy_items d ON d.kind = 'domain' AND d.code = res.domain_code
JOIN taxonomy_items r ON r.kind = 'room'   AND r.code = res.room_code
WHERE t.task_id = res.task_id;

INSERT INTO task_attributes (task_id, kind, item_id)
SELECT t.task_id, 'collection_type', ct.item_id
FROM tasks t
JOIN taxonomy_items ct ON ct.kind = 'collection_type' AND ct.code = 'egocentric'
WHERE t.is_legacy
  AND NOT EXISTS (SELECT 1 FROM task_attributes a WHERE a.task_id = t.task_id AND a.kind = 'collection_type')
ON CONFLICT DO NOTHING;

-- Required skills for migrated tasks, from the (collection, agent) rules.
INSERT INTO task_attributes (task_id, kind, item_id)
SELECT DISTINCT t.task_id, 'skill', sr.skill_id
FROM tasks t
JOIN task_attributes a ON a.task_id = t.task_id AND a.kind = 'collection_type'
JOIN skill_requirements sr ON sr.collection_type_id = a.item_id
                          AND sr.agent_type_id = t.agent_type_id
                          AND sr.is_active
WHERE t.is_legacy
  AND NOT EXISTS (SELECT 1 FROM task_attributes s WHERE s.task_id = t.task_id AND s.kind = 'skill')
ON CONFLICT DO NOTHING;


-- Migrated tasks are complete, not "to review": give any still missing an
-- operational focus the first focus of their domain, then clear the
-- internal is_legacy marker (it only exists so the statements above can
-- find the rows they just converted). Idempotent.
UPDATE tasks t
SET operational_focus_id = (
    SELECT l.child_id FROM taxonomy_links l
    JOIN taxonomy_items f ON f.item_id = l.child_id AND f.is_active
    WHERE l.relation = 'domain_focus' AND l.parent_id = t.domain_id AND l.is_active
    ORDER BY f.sort_order, f.item_id LIMIT 1
)
WHERE t.operational_focus_id IS NULL AND t.domain_id IS NOT NULL;

UPDATE tasks SET is_legacy = FALSE WHERE is_legacy;


-- ---------------------------------------------------------------------
-- One-time cleanup (PRD-only taxonomy): earlier builds seeded values that
-- aren't in the client PRD - 4 extra collection types, 6 extra rooms and
-- one object. Switch them off (never delete - tasks may reference them),
-- move tasks off the removed rooms to the nearest PRD room in the same
-- domain, and drop the removed object from tasks. Guarded by a marker so
-- it runs once: if an admin later re-enables one of these on purpose,
-- it's never switched off again.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'migration.prd_taxonomy_cleanup') THEN
        RETURN;
    END IF;

    UPDATE tasks t
    SET room_id = dst.item_id
    FROM (VALUES
        ('garden', 'garage'), ('gym', 'office_space'), ('classroom', 'office_space'),
        ('hotel', 'restaurant'), ('loading_dock', 'logistics_depot'), ('construction_site', 'warehouse')
    ) AS m(from_code, to_code)
    JOIN taxonomy_items src ON src.kind = 'room' AND src.code = m.from_code
    JOIN taxonomy_items dst ON dst.kind = 'room' AND dst.code = m.to_code
    WHERE t.room_id = src.item_id;

    DELETE FROM task_attributes a
    USING taxonomy_items i
    WHERE a.item_id = i.item_id AND i.kind = 'object' AND i.code = 'garden_tools';

    UPDATE taxonomy_items i SET is_active = FALSE, updated_at = NOW()
    WHERE (i.kind, i.code) IN (VALUES
        ('collection_type', 'exocentric'), ('collection_type', 'synthetic'),
        ('collection_type', 'multi_view'), ('collection_type', 'autonomous'),
        ('room', 'garden'), ('room', 'gym'), ('room', 'classroom'), ('room', 'hotel'),
        ('room', 'loading_dock'), ('room', 'construction_site'),
        ('object', 'garden_tools'));

    UPDATE taxonomy_links l SET is_active = FALSE, updated_at = NOW()
    FROM taxonomy_items i
    WHERE (l.parent_id = i.item_id OR l.child_id = i.item_id)
      AND (i.kind, i.code) IN (VALUES
        ('collection_type', 'exocentric'), ('collection_type', 'synthetic'),
        ('collection_type', 'multi_view'), ('collection_type', 'autonomous'),
        ('room', 'garden'), ('room', 'gym'), ('room', 'classroom'), ('room', 'hotel'),
        ('room', 'loading_dock'), ('room', 'construction_site'),
        ('object', 'garden_tools'));

    UPDATE taxonomy_applicability a SET is_active = FALSE, updated_at = NOW()
    FROM taxonomy_items i
    WHERE a.target_id = i.item_id AND i.kind = 'collection_type'
      AND i.code IN ('exocentric', 'synthetic', 'multi_view', 'autonomous');

    UPDATE skill_requirements r SET is_active = FALSE, updated_at = NOW()
    FROM taxonomy_items i
    WHERE r.collection_type_id = i.item_id AND i.kind = 'collection_type'
      AND i.code IN ('exocentric', 'synthetic', 'multi_view', 'autonomous');

    INSERT INTO app_settings (key, value) VALUES ('migration.prd_taxonomy_cleanup', '{"done": true}'::jsonb);
END $$;


-- ---------------------------------------------------------------------
-- One-time purge: permanently delete the non-PRD values switched off
-- above (4 collection types, 6 rooms, 1 object) together with their
-- links/rules - but only ones no task references; anything still in use
-- simply stays switched off. Guarded by a marker so it runs once.
-- ---------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'migration.prd_taxonomy_purge') THEN
        RETURN;
    END IF;

    CREATE TEMP TABLE _purge ON COMMIT DROP AS
    SELECT i.item_id FROM taxonomy_items i
    WHERE (i.kind, i.code) IN (VALUES
        ('collection_type', 'exocentric'), ('collection_type', 'synthetic'),
        ('collection_type', 'multi_view'), ('collection_type', 'autonomous'),
        ('room', 'garden'), ('room', 'gym'), ('room', 'classroom'), ('room', 'hotel'),
        ('room', 'loading_dock'), ('room', 'construction_site'),
        ('object', 'garden_tools'))
      AND NOT EXISTS (SELECT 1 FROM task_attributes a WHERE a.item_id = i.item_id)
      AND NOT EXISTS (SELECT 1 FROM tasks t WHERE i.item_id IN
                      (t.agent_type_id, t.domain_id, t.room_id, t.operational_focus_id));

    DELETE FROM taxonomy_links WHERE parent_id IN (SELECT item_id FROM _purge) OR child_id IN (SELECT item_id FROM _purge);
    DELETE FROM taxonomy_applicability WHERE target_id IN (SELECT item_id FROM _purge);
    DELETE FROM skill_requirements WHERE collection_type_id IN (SELECT item_id FROM _purge);
    DELETE FROM taxonomy_items WHERE item_id IN (SELECT item_id FROM _purge);

    INSERT INTO app_settings (key, value) VALUES ('migration.prd_taxonomy_purge', '{"done": true}'::jsonb);
END $$;

-- ---------------------------------------------------------------------
-- A deleted task can't have open work: close any assignment (and its
-- recording) still active on an inactive task. The API does this at delete
-- time now (crud/task.py::soft_delete); this catches rows left behind by
-- earlier builds. Idempotent - safe on every boot.
-- ---------------------------------------------------------------------
UPDATE recording_logs r SET is_active = FALSE, updated_at = NOW()
FROM recorder_assignments a
JOIN tasks t ON t.task_id = a.task_id
WHERE r.assignment_id = a.recorder_assignment_id AND r.is_active AND NOT t.is_active;

UPDATE recorder_assignments a SET is_active = FALSE, updated_at = NOW()
FROM tasks t
WHERE t.task_id = a.task_id AND a.is_active AND NOT t.is_active;

-- ---------------------------------------------------------------------
-- The client doc calls it just "Robo Dog". Only the old seeded name is
-- touched, so an admin's own rename is never overwritten. Idempotent.
-- ---------------------------------------------------------------------
UPDATE taxonomy_items SET name = 'Robo Dog', updated_at = NOW()
WHERE kind = 'agent_type' AND code = 'robo_dog' AND name = 'Robo Dog (Quadruped)';

-- Profile picture version (epoch ms of the last upload; NULL = none).
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_version BIGINT;

-- Optional company employee ID (unique when given).
ALTER TABLE users ADD COLUMN IF NOT EXISTS emp_id VARCHAR(50);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_emp_id ON users (LOWER(emp_id)) WHERE emp_id IS NOT NULL;

-- Shifts are managed on the Shifts page (create / edit / active), so the name
-- is free text now instead of the fixed morning / evening / night enum.
DO $$ BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_name = 'shifts' AND column_name = 'name') = 'USER-DEFINED' THEN
        ALTER TABLE shifts ALTER COLUMN name TYPE VARCHAR(50) USING name::text;
    END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shifts_name_lower ON shifts (LOWER(name));

-- Duplicate / look-alike task check (services/task_duplicates.py).
-- pg_trgm ships with Postgres (trusted since PG13). If it can't be installed
-- the app falls back to a slower in-app comparison - startup never fails here.
DO $$ BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pg_trgm not available: %', SQLERRM;
END $$;
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
        CREATE INDEX IF NOT EXISTS idx_tasks_title_trgm ON tasks
            USING gin (lower(title) gin_trgm_ops) WHERE is_active AND replicated_from IS NULL;
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_tasks_room_live ON tasks (room_id) WHERE is_active AND replicated_from IS NULL;

-- Change history (services/audit.py) - starts with the Task Taxonomy.
-- Append-only: rows are written in the same transaction as the change and
-- can never be edited or deleted (the trigger below refuses it, for every
-- database user the app connects as). changed_by_name is a snapshot, so no
-- foreign key ever needs to touch an old row.
CREATE TABLE IF NOT EXISTS audit_log (
    audit_id         BIGSERIAL PRIMARY KEY,
    area             VARCHAR(40)  NOT NULL,
    action           VARCHAR(40)  NOT NULL,
    target_type      VARCHAR(60)  NOT NULL,
    target_label     VARCHAR(255) NOT NULL,
    summary          TEXT         NOT NULL,
    before           JSONB,
    after            JSONB,
    changed_by       BIGINT,
    changed_by_name  VARCHAR(255),
    changed_at       TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE audit_log ALTER COLUMN changed_at SET DEFAULT clock_timestamp();
CREATE INDEX IF NOT EXISTS idx_audit_log_area_time ON audit_log (area, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_changed_by ON audit_log (changed_by);
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_log_append_only ON audit_log;
CREATE TRIGGER trg_audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();

-- ---------------------------------------------------------------------
-- QA review is now binary (approve / reject + a mandatory comment): the
-- pass rate is no longer asked for. Older reviews keep their score; new
-- ones leave it empty. The 0-100 check still applies when one is given.
-- ---------------------------------------------------------------------
ALTER TABLE qa_feedback ALTER COLUMN pass_rate DROP NOT NULL;

-- ---------------------------------------------------------------------
-- Link to the uploaded video (Drive / storage URL) so QA can open the
-- actual recording straight from the review screen. Optional.
-- ---------------------------------------------------------------------
ALTER TABLE recording_logs ADD COLUMN IF NOT EXISTS video_url TEXT;

-- =====================================================================
-- END alter.sql
-- =====================================================================
