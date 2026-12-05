-- =====================================================================
-- SEED: bootstrap roles, shifts, the initial super_admin user, and the
-- default task category list.
--
-- Runs AFTER schema.sql but BEFORE alter.sql, gated by
-- settings.RUN_SEED_DATA (see app/core/migrate.py), which defaults to
-- true in every environment - including production.
--
-- This is intentional and split into two kinds of data:
--   1. STRUCTURAL data (roles, shifts, task categories) - the app is
--      non-functional without at least one of each (every user/task row
--      has a NOT NULL foreign key to a role/shift/category), so this
--      always runs everywhere, dev and prod alike.
--   2. EXACTLY ONE bootstrap login (below) - a generic "system" account,
--      not a personal one, so there's always a way to log in on a fresh
--      production database and start creating real users from the UI.
--      No demo/mock users or tasks are seeded anywhere - that was
--      deliberately removed.
--
-- If you truly want zero automatic seeding (including this bootstrap
-- account), set RUN_SEED_DATA=false for that environment and create
-- roles/shifts/the first super_admin by hand instead.
--
-- Every statement is idempotent: safe to re-run on every container start,
-- and safe to run against a database that already has real data in it
-- (ON CONFLICT DO NOTHING everywhere, never overwrites existing rows).
-- =====================================================================

BEGIN;

-- Roles -----------------------------------------------------------------
-- (No permission columns here - see the `permissions` / `role_permissions`
-- tables further down in schema.sql for the real, dynamic RBAC system.)
INSERT INTO roles (role_id, name, description, created_by, updated_by)
VALUES (1, 'super_admin', 'Full system access', 1, 1)
ON CONFLICT (role_id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('roles', 'role_id'),
              COALESCE((SELECT MAX(role_id) FROM roles), 1));

INSERT INTO roles (name, description, created_by, updated_by)
SELECT 'admin', 'Administrator', 1, 1
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'admin');

INSERT INTO roles (name, description, created_by, updated_by)
SELECT 'qa', 'Quality assurance reviewer', 1, 1
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'qa');

INSERT INTO roles (name, description, created_by, updated_by)
SELECT 'recorder', 'Recorder', 1, 1
WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'recorder');

-- Shifts ------------------------------------------------------------------
-- Morning 7:30 AM - 4:30 PM, Evening 4:30 PM - 1:30 AM, Night 1:00 AM - 8:00 AM.
-- More shifts can always be added later via the Shifts screen.
INSERT INTO shifts (shift_id, name, start_time, end_time, description,
                    is_active, created_by, updated_by)
VALUES (1, 'morning', '07:30', '16:30', 'Morning shift (7:30 AM - 4:30 PM)', TRUE, 1, 1)
ON CONFLICT (shift_id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('shifts', 'shift_id'),
              COALESCE((SELECT MAX(shift_id) FROM shifts), 1));

INSERT INTO shifts (name, start_time, end_time, description, is_active, created_by, updated_by)
SELECT 'evening', '16:30', '01:30', 'Evening shift (4:30 PM - 1:30 AM)', TRUE, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM shifts WHERE name = 'evening');

INSERT INTO shifts (name, start_time, end_time, description, is_active, created_by, updated_by)
SELECT 'night', '01:00', '08:00', 'Night shift (1:00 AM - 8:00 AM)', TRUE, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM shifts WHERE name = 'night');

-- Bootstrap super_admin user (user_id = 1) ---------------------------------
-- A generic system account, not a personal one - self-referential
-- created_by/updated_by (1,1) so the audit trail correctly shows it was
-- created by "the system" rather than crediting any individual.
-- Password is set below (bcrypt hash of a default password). Can sign in
-- immediately; must_change_password is FALSE since this password was
-- deliberately chosen, not auto-generated - change it after first login
-- if you'd rather it not stay as the default.

INSERT INTO users (user_id, email, name, labeller_id,
                   role_id, shift_id,
                   password_hash, must_change_password,
                   is_approved, is_active,
                   created_by, updated_by)
VALUES (1, 'systemuser@gmail.com', 'System User', 'SYSTEM-0001',
        (SELECT role_id FROM roles WHERE name = 'super_admin'),
        (SELECT shift_id FROM shifts WHERE name = 'morning'),
        '$2b$12$pyNh1rMd7166uoP.mjzcH.SZfzcPreYxcqnMRuZPPCSalG5i4TAyC',
        FALSE, TRUE, TRUE, 1, 1)
ON CONFLICT (user_id) DO NOTHING;

SELECT setval(pg_get_serial_sequence('users', 'user_id'),
              COALESCE((SELECT MAX(user_id) FROM users), 1));

-- Default task categories --------------------------------------------------
-- Environment tag noted in the description as a starting hint; each task
-- still sets its own environment explicitly when created.
DO $$
DECLARE
    u_super BIGINT := 1;
BEGIN
    INSERT INTO task_categories (name, description, created_by, updated_by) VALUES
        ('cleaning',                          'Cleaning (Office/Outdoor)',                      u_super, u_super),
        ('home_spaces',                       'Home spaces (Office/Outdoor)',                   u_super, u_super),
        ('kitchen_and_food',                  'Kitchen and Food (Office/Outdoor)',               u_super, u_super),
        ('laundry_and_fabric',                'Laundry and Fabric (Outdoor)',                    u_super, u_super),
        ('office_and_workspace',               'Office and Workspace (Office)',                  u_super, u_super),
        ('pet_care',                          'Pet Care (Office)',                               u_super, u_super),
        ('manufacturing',                     'Manufacturing (Office/Outdoor)',                  u_super, u_super),
        ('repair_services',                   'Repair Services (Office/Outdoor)',                u_super, u_super),
        ('garden_and_outdoor',                'Garden and Outdoor (Office/Outdoor)',             u_super, u_super),
        ('home_maintenance',                  'Home Maintenance (Outdoor)',                      u_super, u_super),
        ('tool_and_workshop',                 'Tool and Workshop (Outdoor)',                     u_super, u_super),
        ('vehicle_and_garage',                'Vehicle and Garage (Outdoor)',                    u_super, u_super),
        ('retail_operations',                 'Retail Operations (Outdoor)',                     u_super, u_super),
        ('safety_and_security',               'Safety and Security (Office/Outdoor)',            u_super, u_super),
        ('shopping_retail_customer',          'Shopping-Retail Customer (Outdoor)',              u_super, u_super),
        ('commercial_cleaning',               'Commercial Cleaning (Outdoor)',                   u_super, u_super),
        ('event_services',                    'Event Services (Office/Outdoor)',                 u_super, u_super),
        ('first_aid_medical_tasks',           'First Aid Medical Tasks (Office/Outdoor)',        u_super, u_super),
        ('fitness_and_recreation_tasks',      'Fitness and Recreation Tasks (Office/Outdoor)',   u_super, u_super),
        ('general_manipulation',              'General Manipulation (Office/Outdoor)',           u_super, u_super),
        ('hospitality',                       'Hospitality (Office/Outdoor)',                    u_super, u_super),
        ('logistics_and_delivery',            'Logistics and Delivery (Office/Outdoor)',         u_super, u_super),
        ('construction',                      'Construction (Outdoor)',                          u_super, u_super),
        ('printing_and_publishing',           'Printing and Publishing (Office)',                u_super, u_super),
        ('industrial_and_warehouse',          'Industrial and Warehouse (Outdoor)',              u_super, u_super),
        ('automotive',                        'Automotive (Outdoor)',                            u_super, u_super),
        ('commercial_food_services',          'Commercial Food Services (Office/Outdoor)',       u_super, u_super),
        ('healthcare',                        'Healthcare (Outdoor)',                            u_super, u_super),
        ('landscaping',                       'Landscaping (Outdoor)',                           u_super, u_super),
        ('crafts_and_technical_hobbies',      'Crafts and Technical Hobbies (Office/Outdoor)',   u_super, u_super),
        ('hospital_operations_non_clinical',  'Hospital Operations, Non-Clinical (Outdoor)',     u_super, u_super),
        ('elder_care_support',                'Elder Care Support (Office/Outdoor)',             u_super, u_super),
        ('childcare_daycare_operations',      'Childcare / Daycare Operations (Outdoor)',        u_super, u_super),
        ('mailroom_office_logistics',         'Mailroom and Office Logistics (Office/Outdoor)',  u_super, u_super),
        ('hotel_operations_back_of_house',    'Hotel Operations, Back-of-house (Outdoor)',       u_super, u_super),
        ('classroom_at_school',               'Classroom at School (Outdoor)',                   u_super, u_super)
    ON CONFLICT (name) DO NOTHING;
END $$;

COMMIT;

-- =====================================================================
-- Default role_permissions (what admin/qa/recorder can do out of the box)
-- are applied in Python, not here - see
-- app/core/permissions.py:sync_default_role_permissions(). That has to
-- run AFTER the `permissions` table is populated by sync_permissions(),
-- which happens after this file runs, so it can't be done in plain SQL.
-- It's non-destructive: it only fills in a role that currently has zero
-- permissions, so it never overwrites anything an admin later customizes.
-- =====================================================================
