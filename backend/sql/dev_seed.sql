-- =====================================================================
-- DEV_SEED: demo logins + sample tasks, layered on top of seed.sql's
-- production bootstrap data.
--
-- Runs AFTER seed.sql but BEFORE alter.sql, gated by
-- settings.RUN_DEV_SEED_DATA (see app/core/migrate.py) - which defaults
-- to true in EVERY environment, production included, so a fresh
-- deployment has real demo accounts and a task catalogue to click
-- through immediately instead of just the one systemuser login.
-- Overridable per deployment (set RUN_DEV_SEED_DATA=false) if a specific
-- environment wants to skip it.
--
-- Seeds:
--   - 1 extra super_admin, 2 admins, 5 QA, 5 recorders (13 logins)
--   - 25 root tasks (one per category below), with the first replicated
--     into 10 copies so replication/assignment flows have real data to
--     click through without manually creating it every time.
--
-- Every account's password is "<email-local-part>@123" (e.g.
-- admin1@gmail.com -> admin1@123), matching the bootstrap
-- systemuser convention in seed.sql.
--
-- Idempotent: ON CONFLICT DO NOTHING everywhere, safe to re-run on every
-- container start without duplicating or overwriting rows.
-- =====================================================================

BEGIN;

-- Demo users --------------------------------------------------------------
-- Shifts rotate across morning/evening/night so the data isn't all
-- clustered on one shift. created_by/updated_by = 1 (the systemuser
-- bootstrap account from seed.sql).
INSERT INTO users (email, name, labeller_id, role_id, shift_id,
                   password_hash, must_change_password, is_approved, is_active,
                   created_by, updated_by)
VALUES

    ('admin1@gmail.com', 'Admin One', 'LBX-ADMN-001',
     (SELECT role_id FROM roles WHERE name = 'admin'),
     (SELECT shift_id FROM shifts WHERE name = 'morning'),
     '$2b$12$Y62xkw0FKU8KYmMosPwg2OBQGAn.V0v.SxUZ0/ivU3nHEHnhMB8La',
     FALSE, TRUE, TRUE, 1, 1),
    ('admin2@gmail.com', 'Admin Two', 'LBX-ADMN-002',
     (SELECT role_id FROM roles WHERE name = 'admin'),
     (SELECT shift_id FROM shifts WHERE name = 'evening'),
     '$2b$12$tUbKzpa2JjlHVMPhIMC4f.3dZ0dCckhXxGlvWmqEhO9pqiRtX0jiO',
     FALSE, TRUE, TRUE, 1, 1),

    ('qa1@gmail.com', 'QA One', 'LBX-QA-001',
     (SELECT role_id FROM roles WHERE name = 'qa'),
     (SELECT shift_id FROM shifts WHERE name = 'morning'),
     '$2b$12$aadDaHbR3UZ538rBt89ZYOOvhkoAfsjNZgxtTkkcUPuPgtsNKPC0G',
     FALSE, TRUE, TRUE, 1, 1),
    ('qa2@gmail.com', 'QA Two', 'LBX-QA-002',
     (SELECT role_id FROM roles WHERE name = 'qa'),
     (SELECT shift_id FROM shifts WHERE name = 'evening'),
     '$2b$12$HaDAsRvn3H6HXwM0fWlG0OHmO777geTekphs9BQLPDRcK.rBQIgXe',
     FALSE, TRUE, TRUE, 1, 1),
    ('qa3@gmail.com', 'QA Three', 'LBX-QA-003',
     (SELECT role_id FROM roles WHERE name = 'qa'),
     (SELECT shift_id FROM shifts WHERE name = 'night'),
     '$2b$12$8Gafj2s5wOnlPoQycf3fgeiX608f/mFzeLm8/Hu1tDDSDxWKsdYf6',
     FALSE, TRUE, TRUE, 1, 1),
    ('qa4@gmail.com', 'QA Four', 'LBX-QA-004',
     (SELECT role_id FROM roles WHERE name = 'qa'),
     (SELECT shift_id FROM shifts WHERE name = 'morning'),
     '$2b$12$3PJdCJ9XH3HT7X0DV8waq.JfalLrNvKH2qYIr3Y/LI/PYK5os.1Bm',
     FALSE, TRUE, TRUE, 1, 1),
    ('qa5@gmail.com', 'QA Five', 'LBX-QA-005',
     (SELECT role_id FROM roles WHERE name = 'qa'),
     (SELECT shift_id FROM shifts WHERE name = 'evening'),
     '$2b$12$NJEoUpoWzPLI2q0vCgK0seO1muMl0rYRvVqITiC0WbEo3LEIPVI9q',
     FALSE, TRUE, TRUE, 1, 1),

    ('recorder1@gmail.com', 'Recorder One', 'LBX-RCDR-001',
     (SELECT role_id FROM roles WHERE name = 'recorder'),
     (SELECT shift_id FROM shifts WHERE name = 'morning'),
     '$2b$12$4yT96fFhq3jT/Jkd8ToLJ.oY4oR0jnvEnIdHJTq.y72DpVn/F06aG',
     FALSE, TRUE, TRUE, 1, 1),
    ('recorder2@gmail.com', 'Recorder Two', 'LBX-RCDR-002',
     (SELECT role_id FROM roles WHERE name = 'recorder'),
     (SELECT shift_id FROM shifts WHERE name = 'evening'),
     '$2b$12$i1S5aRqElMiavYo3T7UO9uZECjDBIW/6AvJ/70lOycdWKKzqd/5iC',
     FALSE, TRUE, TRUE, 1, 1),
    ('recorder3@gmail.com', 'Recorder Three', 'LBX-RCDR-003',
     (SELECT role_id FROM roles WHERE name = 'recorder'),
     (SELECT shift_id FROM shifts WHERE name = 'night'),
     '$2b$12$Scr9Iq2ZapsKRCeU.X/C2.b5NgBXRVl7FSFbqRuuSdr2TxATFrscS',
     FALSE, TRUE, TRUE, 1, 1),
    ('recorder4@gmail.com', 'Recorder Four', 'LBX-RCDR-004',
     (SELECT role_id FROM roles WHERE name = 'recorder'),
     (SELECT shift_id FROM shifts WHERE name = 'morning'),
     '$2b$12$x.fEVq.hLhAm4D9VLxUwtuzy0SjSWr2/2l2tdCYWeWNbF5EBQn2lO',
     FALSE, TRUE, TRUE, 1, 1),
    ('recorder5@gmail.com', 'Recorder Five', 'LBX-RCDR-005',
     (SELECT role_id FROM roles WHERE name = 'recorder'),
     (SELECT shift_id FROM shifts WHERE name = 'evening'),
     '$2b$12$emt7UZJ4V0Bniojp/7Lbzu2PSSt0ZoLC/.WAn4i8wvOvMn15pjNri',
     FALSE, TRUE, TRUE, 1, 1)
ON CONFLICT (email) DO NOTHING;

-- Demo tasks ----------------------------------------------------------------
-- Live in demo_tasks.sql (task v2 format), which runs after alter.sql
-- because it needs the v2 task columns. The pre-v2 office demo tasks that
-- used to be inserted here are retired by that file.

COMMIT;
