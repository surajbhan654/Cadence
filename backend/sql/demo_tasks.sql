-- =====================================================================
-- DEMO TASKS (task v2 / PRD-EAI-2026-V2 format).
--
-- Runs after alter.sql (it needs the v2 task columns) and, like
-- dev_seed.sql, only when settings.RUN_DEV_SEED_DATA is on.
--
-- A dozen realistic tasks across every domain and agent, modelled on the
-- PRD's sample manifests (TSK-RES-001..004 etc.). Each one is identified by
-- specs.demo_code, so re-running never duplicates it and task keys come
-- from the same per-domain counter the app uses (no collisions).
--
-- Also retires, once, the pre-v2 office demo tasks that dev_seed.sql used
-- to insert (TASK-001..TASK-00P and TASK-001C01..C10) - except any that are
-- currently assigned (or whose copies are), so no in-flight work vanishes.
-- =====================================================================

DO $$
DECLARE
    d RECORD;
    v_task_id BIGINT;
    v_prefix TEXT;
    v_n BIGINT;
    v_agent BIGINT;
BEGIN
    FOR d IN
        SELECT * FROM (VALUES
            -- demo_code, category, agent, collection types, domain, room, objects, focus,
            -- gender, handedness, age, lighting, obstacle, friction, priority, minutes, title, description
            ('res_chop', 'kitchen_and_food', 'human', 'egocentric,kinematic', 'residential', 'kitchen', 'knife',
             'fine_motor_skill', 'male', 'left', 'young_adult', 'day', NULL, NULL, 'P1', 5,
             'Chop vegetables with a chef''s knife',
             'Chop a cucumber on a wooden board using a chef''s knife with a left-dominant grasp. Keep both hands in frame throughout.'),
            ('res_remote', 'home_spaces', 'human', 'egocentric', 'residential', 'living_room', 'remote_control',
             'home_automation', 'female', 'right', 'senior', 'dim', NULL, NULL, 'P2', 3,
             'Operate the TV remote and set it down',
             'Pick up the TV remote, navigate to the settings menu and back, then place the remote on the side table.'),
            ('res_laundry', 'laundry_and_fabric', 'industrial_arm', 'human_guided', 'residential', 'bedroom', 'laundry',
             'fine_motor_skill', 'female', 'right', 'young_adult', 'day', NULL, NULL, 'P2', 10,
             'Fold laundry by teleoperating the arm',
             'Using the leader-follower rig, guide the arm to fold two t-shirts and a pair of trousers and stack them in the cabinet.'),
            ('res_drill', 'tool_and_workshop', 'human', 'kinematic', 'residential', 'garage', 'power_tool',
             'fine_motor_skill', 'male', 'ambidextrous', 'middle_aged', 'day', NULL, 'medium', 'P2', 8,
             'Fasten a shelf with a power drill',
             'Drive four screws into a wall-mounted wooden shelf bracket with a cordless drill, switching hands halfway.'),
            ('res_sink', 'cleaning', 'human', 'egocentric', 'residential', 'bathroom', 'cleaning_equipment',
             'daily_living_assistance', 'non_binary', 'right', 'young_adult', 'dim', NULL, 'low', 'P3', 6,
             'Clean the bathroom sink',
             'Spray and wipe the sink basin and tap with a cloth, then rinse and wipe dry.'),
            ('com_pos', 'retail_operations', 'human', 'egocentric', 'commercial', 'retail_store', 'pos_terminal',
             'public_interaction', 'female', 'left', 'middle_aged', 'day', 'medium', NULL, 'P1', 4,
             'Ring up a sale at the POS terminal',
             'Scan three items, apply a discount, take a card payment and hand over the receipt.'),
            ('com_tray', 'hospitality', 'robo_dog', 'egocentric', 'commercial', 'restaurant', 'tray',
             'service_delivery', NULL, NULL, NULL, 'dim', 'high', 'medium', 'P2', 7,
             'Carry a tray between restaurant tables',
             'Walk the quadruped with a mounted tray from the kitchen pass to table 4, avoiding chairs and people.'),
            ('com_office_map', 'office_and_workspace', 'drone', 'egocentric', 'commercial', 'office_space', 'stock_items',
             'environmental_navigation', NULL, NULL, NULL, 'day', 'medium', NULL, 'P3', 6,
             'Map the office corridors in FPV',
             'Fly a slow FPV loop through the main office corridor at desk height, holding position at each doorway for 3 seconds.'),
            ('ind_screws', 'manufacturing', 'industrial_arm', 'kinematic', 'industrial', 'assembly_line', 'power_tool',
             'high_precision_assembly', NULL, NULL, NULL, 'day', NULL, 'high', 'P0', 9,
             'Fasten screws on the assembly fixture',
             'Run the arm through the six-screw fastening sequence on the test fixture, logging joint torques for each screw.'),
            ('ind_sort', 'industrial_and_warehouse', 'human', 'egocentric,kinematic', 'industrial', 'warehouse', 'sorting_bin',
             'heavy_material_handling', 'male', 'right', 'young_adult', 'day', 'high', 'medium', 'P1', 12,
             'Sort parcels into bins',
             'Lift parcels from the inbound pallet and sort them into three bins by label colour, 20 parcels in total.'),
            ('ind_inventory', 'industrial_and_warehouse', 'drone', 'egocentric,kinematic', 'industrial', 'warehouse', 'pallet',
             'safety_protocols', NULL, NULL, NULL, 'dim', 'high', NULL, 'P2', 10,
             'Inventory scan over pallet racks',
             'Fly along aisle B at rack height, pausing over each pallet label long enough to read it.'),
            ('ind_patrol', 'logistics_and_delivery', 'robo_dog', 'kinematic', 'industrial', 'logistics_depot', 'pallet',
             'safety_protocols', NULL, NULL, NULL, 'night', 'high', 'low', 'P2', 15,
             'Patrol depot aisles at night',
             'Teleoperate the quadruped on a full patrol of the depot aisles, stepping around pallets and over floor cables.')
        ) AS v(demo_code, category, agent, collections, domain, room, objects, focus,
               gender, handedness, age_group, lighting, obstacle, friction, priority, minutes, title, description)
    LOOP
        CONTINUE WHEN EXISTS (SELECT 1 FROM tasks WHERE specs->>'demo_code' = d.demo_code);

        SELECT item_id INTO v_agent FROM taxonomy_items WHERE kind = 'agent_type' AND code = d.agent;
        -- Taxonomy seeding may be disabled for this deployment - then skip.
        CONTINUE WHEN v_agent IS NULL;

        SELECT COALESCE(meta->>'key_prefix', upper(left(code, 3))) INTO v_prefix
        FROM taxonomy_items WHERE kind = 'domain' AND code = d.domain;
        INSERT INTO task_key_counters (prefix, last_value) VALUES (v_prefix, 1)
        ON CONFLICT (prefix) DO UPDATE SET last_value = task_key_counters.last_value + 1
        RETURNING last_value INTO v_n;

        INSERT INTO tasks (task_key, category_id, priority, title, description, estimated_time_minutes,
                           agent_type_id, domain_id, room_id, operational_focus_id,
                           generation_source, specs, status, created_by, updated_by)
        VALUES (
            'TSK-' || v_prefix || '-' || lpad(v_n::text, 3, '0'),
            (SELECT task_category_id FROM task_categories WHERE name = d.category),
            d.priority::task_priority, d.title, d.description, d.minutes,
            v_agent,
            (SELECT item_id FROM taxonomy_items WHERE kind = 'domain' AND code = d.domain),
            (SELECT item_id FROM taxonomy_items WHERE kind = 'room' AND code = d.room),
            (SELECT item_id FROM taxonomy_items WHERE kind = 'operational_focus' AND code = d.focus),
            'manual', jsonb_build_object('demo_code', d.demo_code), 'approved', 1, 1
        )
        RETURNING task_id INTO v_task_id;

        INSERT INTO task_attributes (task_id, kind, item_id)
        SELECT v_task_id, 'collection_type', i.item_id
        FROM unnest(string_to_array(d.collections, ',')) AS c(code)
        JOIN taxonomy_items i ON i.kind = 'collection_type' AND i.code = c.code
        UNION
        SELECT v_task_id, 'object', i.item_id
        FROM unnest(string_to_array(d.objects, ',')) AS o(code)
        JOIN taxonomy_items i ON i.kind = 'object' AND i.code = o.code
        UNION
        SELECT v_task_id, p.kind, i.item_id
        FROM (VALUES ('gender', d.gender), ('handedness', d.handedness), ('age_group', d.age_group),
                     ('lighting', d.lighting), ('obstacle_density', d.obstacle), ('surface_friction', d.friction)) AS p(kind, code)
        JOIN taxonomy_items i ON i.kind = p.kind AND i.code = p.code
        ON CONFLICT DO NOTHING;

        -- Required skills, from the (collection type, agent) rules.
        INSERT INTO task_attributes (task_id, kind, item_id)
        SELECT DISTINCT v_task_id, 'skill', sr.skill_id
        FROM task_attributes a
        JOIN skill_requirements sr ON sr.collection_type_id = a.item_id AND sr.agent_type_id = v_agent AND sr.is_active
        WHERE a.task_id = v_task_id AND a.kind = 'collection_type'
        ON CONFLICT DO NOTHING;
    END LOOP;

    -- One-time: retire the pre-v2 demo tasks (see header).
    IF NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'migration.retire_legacy_demo_tasks') THEN
        UPDATE tasks t SET is_active = FALSE, updated_at = NOW()
        WHERE t.is_active
          AND (t.task_key ~ '^TASK-00[1-9A-P]$' OR t.task_key ~ '^TASK-001C(0[1-9]|10)$')
          AND NOT EXISTS (
              -- keep it if it, its parent, or any of its copies is assigned
              SELECT 1 FROM recorder_assignments a
              JOIN tasks f ON f.task_id = a.task_id
              WHERE a.is_active AND a.status NOT IN ('skipped', 'reassigned')
                AND (f.task_id = t.task_id              -- itself
                     OR f.replicated_from = t.task_id   -- one of its copies
                     OR f.task_id = t.replicated_from)  -- its parent
          );
        INSERT INTO app_settings (key, value) VALUES ('migration.retire_legacy_demo_tasks', '{"done": true}'::jsonb);
    END IF;
END $$;


-- ---------------------------------------------------------------------
-- Demo activity on the demo tasks, so every dashboard card and list has
-- something real to show: one task in each workflow state. Seeded once
-- (marker), and only when the demo tasks + demo users exist.
--   res_chop    recorder1  assigned
--   res_drill   recorder3  assigned
--   com_pos     recorder2  in progress (recording started)
--   ind_sort    recorder3  submitted, awaiting QA (qa1)
--   ind_screws  recorder2  QA asked for rework
--   res_remote  recorder1  completed, approved by qa1 (95%)
-- ---------------------------------------------------------------------
DO $$
DECLARE
    a RECORD;
    v_task BIGINT;
    v_rec BIGINT;
    v_qa BIGINT;
    v_admin BIGINT;
    v_assignment BIGINT;
    v_log BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo.activity_seeded') THEN
        RETURN;
    END IF;
    SELECT user_id INTO v_qa FROM users WHERE email = 'qa1@gmail.com';
    SELECT user_id INTO v_admin FROM users WHERE email = 'admin1@gmail.com';
    IF v_qa IS NULL OR v_admin IS NULL THEN
        RETURN;
    END IF;

    FOR a IN
        SELECT * FROM (VALUES
            ('res_chop',   'recorder1@gmail.com', 'assigned',          NULL,             NULL,  NULL::int, 300),
            ('res_drill',  'recorder3@gmail.com', 'assigned',          NULL,             NULL,  NULL,      240),
            ('com_pos',    'recorder2@gmail.com', 'in_progress',       'in_progress',    NULL,  NULL,      180),
            ('ind_sort',   'recorder3@gmail.com', 'qa_review_pending', 'pending_review', 12,    NULL,      150),
            ('ind_screws', 'recorder2@gmail.com', 'in_progress',       'rework_needed',  9,     64,        120),
            ('res_remote', 'recorder1@gmail.com', 'completed',         'approved',       3,     95,        90)
        ) AS v(demo_code, recorder_email, assignment_status, recording_status, minutes, pass_rate, age_min)
    LOOP
        SELECT task_id INTO v_task FROM tasks WHERE specs->>'demo_code' = a.demo_code AND is_active;
        SELECT user_id INTO v_rec FROM users WHERE email = a.recorder_email;
        CONTINUE WHEN v_task IS NULL OR v_rec IS NULL;

        INSERT INTO recorder_assignments (task_id, recorder_id, assigned_by, shift_id, status,
                                          completed_at, created_by, updated_by, created_at, updated_at)
        SELECT v_task, v_rec, v_admin, u.shift_id, a.assignment_status::assignment_status_enum,
               CASE WHEN a.assignment_status = 'completed' THEN NOW() - make_interval(mins => a.age_min / 3) END,
               v_admin, v_admin, NOW() - make_interval(mins => a.age_min), NOW() - make_interval(mins => a.age_min)
        FROM users u WHERE u.user_id = v_rec
        ON CONFLICT (task_id, recorder_id, assigned_date) DO NOTHING
        RETURNING recorder_assignment_id INTO v_assignment;
        CONTINUE WHEN v_assignment IS NULL OR a.recording_status IS NULL;

        INSERT INTO recording_logs (assignment_id, recorder_id, assigned_qa_id, status,
                                    started_at, ended_at, actual_time_minutes, comment, video_url,
                                    recorded_at, created_by, updated_by)
        VALUES (
            v_assignment, v_rec,
            CASE WHEN a.recording_status <> 'in_progress' THEN v_qa END,
            a.recording_status::recording_status_enum,
            NOW() - make_interval(mins => a.age_min / 2),
            CASE WHEN a.minutes IS NOT NULL THEN NOW() - make_interval(mins => a.age_min / 2) + make_interval(mins => a.minutes) END,
            a.minutes,
            CASE WHEN a.minutes IS NOT NULL THEN 'Recorded in one take, both hands in frame.' END,
            -- the submitted demo task carries a public sample video (MDN, CC0)
            CASE WHEN a.demo_code = 'ind_sort' THEN 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4' END,
            NOW() - make_interval(mins => a.age_min / 2), v_rec, v_rec
        )
        RETURNING recording_log_id INTO v_log;

        IF a.pass_rate IS NOT NULL THEN
            INSERT INTO qa_feedback (recording_log_id, qa_user_id, pass_rate, feedback_text,
                                     is_rework_required, feedback_category, created_by, updated_by)
            VALUES (
                v_log, v_qa, a.pass_rate,
                CASE WHEN a.recording_status = 'rework_needed'
                     THEN 'Torque log is missing for screws 5 and 6 - please re-run the last two.'
                     ELSE 'Clean capture, correct grasp and full menu navigation in frame.' END,
                a.recording_status = 'rework_needed',
                (CASE WHEN a.recording_status = 'rework_needed' THEN 'completeness' ELSE 'accuracy' END)::feedback_category_enum,
                v_qa, v_qa
            );
        END IF;
    END LOOP;

    INSERT INTO app_settings (key, value) VALUES ('demo.activity_seeded', '{"done": true}'::jsonb);
END $$;

-- Databases seeded before the video link existed: give the submitted demo
-- task (ind_sort) its public sample video once. Never overwrites a link.
UPDATE recording_logs rl
   SET video_url = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4'
  FROM recorder_assignments ra
  JOIN tasks t ON t.task_id = ra.task_id
 WHERE rl.assignment_id = ra.recorder_assignment_id
   AND t.specs->>'demo_code' = 'ind_sort'
   AND rl.video_url IS NULL;
