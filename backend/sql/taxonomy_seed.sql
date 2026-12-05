-- =====================================================================
-- TAXONOMY SEED: the starting task taxonomy from PRD-EAI-2026-V2 plus the
-- collection-type x agent matrix agreed with the product team.
--
-- Idempotent: every insert is ON CONFLICT DO NOTHING, and admins remove
-- things by deactivating (is_active = FALSE), never deleting - so running
-- this on every boot never overwrites an admin's edit or brings back a
-- row they switched off. It only ever ADDS rows that don't exist yet.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Items
-- ---------------------------------------------------------------------
INSERT INTO taxonomy_items (kind, code, name, description, sort_order, meta) VALUES
    -- Collection types (PRD Module A)
    ('collection_type', 'egocentric',   'Egocentric (Ego)',            'First-person capture from the agent''s own viewpoint: smart glasses, head/chassis/nose cameras, eye-in-hand.', 10, '{}'),
    ('collection_type', 'kinematic',    'Kinematic',                   'Motion capture, IMUs, force/torque sensors and joint encoders tracking trajectories and posture.', 20, '{}'),
    ('collection_type', 'human_guided', 'Human-Guided',                'Teleoperation, haptic/VR controllers and kinesthetic demonstration of a robotic agent by a human operator.', 30, '{}'),

    -- Agents / hardware (Module B)
    ('agent_type', 'human',          'Human Operator',        'Real human actors performing tasks under specified demographic and physical constraints.', 10, '{}'),
    ('agent_type', 'robo_dog',       'Robo Dog',              'Autonomous or teleoperated 4-legged mobile base for rugged terrain navigation.', 20, '{}'),
    ('agent_type', 'drone',          'Drone / UAV',           'Aerial perception, wide-field surveillance and top-down manipulation mapping.', 30, '{}'),
    ('agent_type', 'industrial_arm', 'Industrial Arm',        '6-DOF / 7-DOF manipulator on a stationary or mobile platform.', 40, '{}'),

    -- Domains (Module C)
    ('domain', 'residential', 'Residential', 'Daily living assistance, home automation, fine motor skill.', 10, '{"key_prefix": "RES"}'),
    ('domain', 'commercial',  'Commercial',  'Service delivery, environmental navigation, public interaction.', 20, '{"key_prefix": "COM"}'),
    ('domain', 'industrial',  'Industrial',  'Heavy material handling, high-precision assembly, safety protocols.', 30, '{"key_prefix": "IND"}'),

    -- Rooms / sub-environments
    ('room', 'kitchen',         'Kitchen',          '', 10, '{}'),
    ('room', 'living_room',     'Living Room',      '', 20, '{}'),
    ('room', 'bedroom',         'Bedroom',          '', 30, '{}'),
    ('room', 'garage',          'Garage',           '', 40, '{}'),
    ('room', 'bathroom',        'Bathroom',         '', 50, '{}'),
    ('room', 'retail_store',    'Retail Store',     '', 60, '{}'),
    ('room', 'office_space',    'Office Space',     '', 70, '{}'),
    ('room', 'restaurant',      'Restaurant',       '', 80, '{}'),
    ('room', 'hospital',        'Hospital',         '', 90, '{}'),
    ('room', 'warehouse',       'Warehouse',        '', 100, '{}'),
    ('room', 'assembly_line',   'Assembly Line',    '', 110, '{}'),
    ('room', 'logistics_depot', 'Logistics Depot',  '', 120, '{}'),

    -- Key interaction objects
    ('object', 'cookware',           'Cookware',            '', 10, '{}'),
    ('object', 'knife',              'Knife',               '', 20, '{}'),
    ('object', 'remote_control',     'Remote Control',      '', 30, '{}'),
    ('object', 'broom',              'Broom',               '', 40, '{}'),
    ('object', 'laundry',            'Laundry',             '', 50, '{}'),
    ('object', 'pos_terminal',       'POS Terminal',        '', 60, '{}'),
    ('object', 'tray',               'Tray',                '', 70, '{}'),
    ('object', 'cleaning_equipment', 'Cleaning Equipment',  '', 80, '{}'),
    ('object', 'stock_items',        'Stock Items',         '', 90, '{}'),
    ('object', 'pallet',             'Pallet',              '', 100, '{}'),
    ('object', 'heavy_conveyor',     'Heavy Conveyor',      '', 110, '{}'),
    ('object', 'power_tool',         'Power Tool',          '', 120, '{}'),
    ('object', 'sorting_bin',        'Sorting Bin',         '', 130, '{}'),

    -- Primary operational focus
    ('operational_focus', 'daily_living_assistance', 'Daily Living Assistance (ADL)', '', 10, '{}'),
    ('operational_focus', 'home_automation',         'Home Automation',               '', 20, '{}'),
    ('operational_focus', 'fine_motor_skill',        'Fine Motor Skill',              '', 30, '{}'),
    ('operational_focus', 'service_delivery',        'Service Delivery',              '', 40, '{}'),
    ('operational_focus', 'environmental_navigation','Environmental Navigation',      '', 50, '{}'),
    ('operational_focus', 'public_interaction',      'Public Interaction',            '', 60, '{}'),
    ('operational_focus', 'heavy_material_handling', 'Heavy Material Handling',       '', 70, '{}'),
    ('operational_focus', 'high_precision_assembly', 'High-Precision Assembly',       '', 80, '{}'),
    ('operational_focus', 'safety_protocols',        'Safety Protocols',              '', 90, '{}'),

    -- Operator skills / badges
    ('skill', 'drone_operation',          'Drone / UAV Operation',        'Certified to pilot a drone manually (RC / GCS) and act as safety pilot.', 10, '{}'),
    ('skill', 'vr_haptic_controller',     'VR / Haptic Controller',       'Operates VR controllers and leader-follower haptic rigs.', 20, '{}'),
    ('skill', 'robo_dog_teleoperation',   'Robo Dog Teleoperation',       'Drives a quadruped via gamepad, controller or VR.', 30, '{}'),
    ('skill', 'industrial_arm_operation', 'Industrial Arm Operation',     'Safe operation of 6/7-DOF manipulators inside a workcell.', 40, '{}'),
    ('skill', 'kinesthetic_demonstration','Kinesthetic Demonstration',    'Teaches an arm by physically guiding it through a motion.', 50, '{}'),
    ('skill', 'mocap_wearable',           'MoCap / Wearable Equipment',   'Fits and calibrates MoCap suits, IMUs, smart glasses and head cameras.', 60, '{}'),

    -- Diversity factors
    ('gender', 'male',       'Male',                     '', 10, '{}'),
    ('gender', 'female',     'Female',                   '', 20, '{}'),
    ('gender', 'non_binary', 'Non-Binary / Diverse',     '', 30, '{}'),

    ('handedness', 'left',         'Left-handed',   '', 10, '{}'),
    ('handedness', 'right',        'Right-handed',  '', 20, '{}'),
    ('handedness', 'ambidextrous', 'Ambidextrous',  '', 30, '{}'),

    ('age_group', 'child',       'Child',          '', 10, '{"min_age": 6,  "max_age": 12}'),
    ('age_group', 'young_adult', 'Young Adult',    '', 20, '{"min_age": 18, "max_age": 30}'),
    ('age_group', 'middle_aged', 'Middle-aged',    '', 30, '{"min_age": 31, "max_age": 55}'),
    ('age_group', 'senior',      'Senior / Elderly','', 40, '{"min_age": 56, "max_age": null}'),

    -- Environmental modifiers
    ('lighting', 'day',   'Day / Bright',  '', 10, '{"lux_min": 300, "lux_max": 1000}'),
    ('lighting', 'dim',   'Dim',           '', 20, '{"lux_min": 50,  "lux_max": 300}'),
    ('lighting', 'night', 'Night / Dark',  '', 30, '{"lux_min": 0,   "lux_max": 50}'),

    ('obstacle_density', 'low',    'Low',    '', 10, '{}'),
    ('obstacle_density', 'medium', 'Medium', '', 20, '{}'),
    ('obstacle_density', 'high',   'High',   '', 30, '{}'),

    ('surface_friction', 'low',    'Low (wet / polished)', '', 10, '{}'),
    ('surface_friction', 'medium', 'Medium',               '', 20, '{}'),
    ('surface_friction', 'high',   'High (rough / rubber)','', 30, '{}')
ON CONFLICT (kind, code) DO NOTHING;


-- ---------------------------------------------------------------------
-- Links (all many-to-many)
-- ---------------------------------------------------------------------

-- Collection type x agent: a row = allowed. Human-Guided is not
-- applicable to a Human agent (humans self-actuate), so that pair is
-- deliberately absent.
INSERT INTO taxonomy_links (relation, parent_id, child_id, meta)
SELECT 'collection_agent', p.item_id, c.item_id, jsonb_build_object('method', v.method)
FROM (VALUES
    ('egocentric', 'human',          'Smart glasses, head-mounted cameras or chest rigs recording first-person gaze and hand-object interaction.'),
    ('egocentric', 'robo_dog',       'Head- or chassis-mounted forward cameras streaming agent-centric data for terrain perception and path planning.'),
    ('egocentric', 'drone',          'FPV / nose camera recording the flight-path perspective for navigation and obstacle avoidance.'),
    ('egocentric', 'industrial_arm', 'Wrist-mounted eye-in-hand camera capturing the end-effector and target workspace.'),
    ('kinematic',  'human',          'Full-body trajectories, joint angles and velocities from wearable IMUs, suits or optical MoCap.'),
    ('kinematic',  'robo_dog',       'Motor telemetry, leg-joint encoders and onboard IMU for gait dynamics and stability.'),
    ('kinematic',  'drone',          '6-DoF pose, angular velocity and linear acceleration from the flight controller IMU and motors.'),
    ('kinematic',  'industrial_arm', 'Joint angles, velocity profiles and motor torques from internal encoders.'),
    ('human_guided','robo_dog',      'Gamepad, controller or VR teleoperation producing expert navigation demonstrations.'),
    ('human_guided','drone',         'Manual piloting via RC transmitter or Ground Control Station.'),
    ('human_guided','industrial_arm','Kinesthetic teaching or leader-follower haptic rigs for pick-and-place policies.')
) AS v(pc, cc, method)
JOIN taxonomy_items p ON p.kind = 'collection_type' AND p.code = v.pc
JOIN taxonomy_items c ON c.kind = 'agent_type'      AND c.code = v.cc
ON CONFLICT (relation, parent_id, child_id) DO NOTHING;

-- Domain -> room
INSERT INTO taxonomy_links (relation, parent_id, child_id)
SELECT 'domain_room', p.item_id, c.item_id
FROM (VALUES
    ('residential', 'kitchen'), ('residential', 'living_room'), ('residential', 'bedroom'),
    ('residential', 'garage'),  ('residential', 'bathroom'),
    ('commercial', 'retail_store'), ('commercial', 'office_space'),
    ('commercial', 'restaurant'),   ('commercial', 'hospital'),
    ('industrial', 'warehouse'), ('industrial', 'assembly_line'), ('industrial', 'logistics_depot')
) AS v(pc, cc)
JOIN taxonomy_items p ON p.kind = 'domain' AND p.code = v.pc
JOIN taxonomy_items c ON c.kind = 'room'   AND c.code = v.cc
ON CONFLICT (relation, parent_id, child_id) DO NOTHING;

-- Room -> object (an object can live in many rooms across domains)
INSERT INTO taxonomy_links (relation, parent_id, child_id)
SELECT 'room_object', p.item_id, c.item_id
FROM (VALUES
    ('kitchen', 'cookware'), ('kitchen', 'knife'), ('kitchen', 'cleaning_equipment'), ('kitchen', 'broom'),
    ('living_room', 'remote_control'), ('living_room', 'broom'), ('living_room', 'cleaning_equipment'),
    ('bedroom', 'laundry'),
    ('garage', 'power_tool'), ('garage', 'broom'),
    ('bathroom', 'cleaning_equipment'), ('bathroom', 'laundry'),
    ('retail_store', 'pos_terminal'), ('retail_store', 'stock_items'), ('retail_store', 'cleaning_equipment'),
    ('office_space', 'cleaning_equipment'), ('office_space', 'stock_items'),
    ('restaurant', 'tray'), ('restaurant', 'knife'), ('restaurant', 'cookware'),
    ('restaurant', 'pos_terminal'), ('restaurant', 'cleaning_equipment'),
    ('hospital', 'tray'), ('hospital', 'cleaning_equipment'),
    ('warehouse', 'pallet'), ('warehouse', 'sorting_bin'), ('warehouse', 'stock_items'), ('warehouse', 'heavy_conveyor'),
    ('assembly_line', 'power_tool'), ('assembly_line', 'heavy_conveyor'), ('assembly_line', 'sorting_bin'),
    ('logistics_depot', 'pallet'), ('logistics_depot', 'heavy_conveyor'), ('logistics_depot', 'sorting_bin')
) AS v(pc, cc)
JOIN taxonomy_items p ON p.kind = 'room'   AND p.code = v.pc
JOIN taxonomy_items c ON c.kind = 'object' AND c.code = v.cc
ON CONFLICT (relation, parent_id, child_id) DO NOTHING;

-- Domain -> operational focus
INSERT INTO taxonomy_links (relation, parent_id, child_id)
SELECT 'domain_focus', p.item_id, c.item_id
FROM (VALUES
    ('residential', 'daily_living_assistance'), ('residential', 'home_automation'), ('residential', 'fine_motor_skill'),
    ('commercial', 'service_delivery'), ('commercial', 'environmental_navigation'), ('commercial', 'public_interaction'),
    ('industrial', 'heavy_material_handling'), ('industrial', 'high_precision_assembly'), ('industrial', 'safety_protocols')
) AS v(pc, cc)
JOIN taxonomy_items p ON p.kind = 'domain'            AND p.code = v.pc
JOIN taxonomy_items c ON c.kind = 'operational_focus' AND c.code = v.cc
ON CONFLICT (relation, parent_id, child_id) DO NOTHING;

-- Object -> operational focus (used to suggest a focus once objects are picked)
INSERT INTO taxonomy_links (relation, parent_id, child_id)
SELECT 'object_focus', p.item_id, c.item_id
FROM (VALUES
    ('cookware', 'daily_living_assistance'), ('cookware', 'fine_motor_skill'),
    ('knife', 'fine_motor_skill'),
    ('remote_control', 'home_automation'),
    ('broom', 'daily_living_assistance'),
    ('laundry', 'daily_living_assistance'), ('laundry', 'fine_motor_skill'),
    ('pos_terminal', 'public_interaction'), ('pos_terminal', 'service_delivery'),
    ('tray', 'service_delivery'),
    ('cleaning_equipment', 'daily_living_assistance'), ('cleaning_equipment', 'environmental_navigation'),
    ('stock_items', 'service_delivery'),
    ('pallet', 'heavy_material_handling'),
    ('heavy_conveyor', 'heavy_material_handling'), ('heavy_conveyor', 'safety_protocols'),
    ('power_tool', 'high_precision_assembly'), ('power_tool', 'safety_protocols'), ('power_tool', 'fine_motor_skill'),
    ('sorting_bin', 'heavy_material_handling')
) AS v(pc, cc)
JOIN taxonomy_items p ON p.kind = 'object'            AND p.code = v.pc
JOIN taxonomy_items c ON c.kind = 'operational_focus' AND c.code = v.cc
ON CONFLICT (relation, parent_id, child_id) DO NOTHING;


-- ---------------------------------------------------------------------
-- Parameter applicability: a kind applies to a task when its agent OR any
-- of its collection types is listed here.
--   demographics  -> human agent, or a human teleoperator (human_guided)
--   lighting / obstacle density -> every agent
--   surface friction -> ground/contact agents (not drones)
-- ---------------------------------------------------------------------
INSERT INTO taxonomy_applicability (kind, target_id)
SELECT v.kind, t.item_id
FROM (VALUES
    ('gender', 'agent_type', 'human'), ('gender', 'collection_type', 'human_guided'),
    ('handedness', 'agent_type', 'human'), ('handedness', 'collection_type', 'human_guided'),
    ('age_group', 'agent_type', 'human'), ('age_group', 'collection_type', 'human_guided'),
    ('lighting', 'agent_type', 'human'), ('lighting', 'agent_type', 'robo_dog'),
    ('lighting', 'agent_type', 'drone'), ('lighting', 'agent_type', 'industrial_arm'),
    ('obstacle_density', 'agent_type', 'human'), ('obstacle_density', 'agent_type', 'robo_dog'),
    ('obstacle_density', 'agent_type', 'drone'), ('obstacle_density', 'agent_type', 'industrial_arm'),
    ('surface_friction', 'agent_type', 'human'), ('surface_friction', 'agent_type', 'robo_dog'),
    ('surface_friction', 'agent_type', 'industrial_arm')
) AS v(kind, target_kind, target_code)
JOIN taxonomy_items t ON t.kind = v.target_kind AND t.code = v.target_code
ON CONFLICT (kind, target_id) DO NOTHING;


-- ---------------------------------------------------------------------
-- Skill requirements per collection type x agent. Any capture with a robot
-- needs someone qualified to run that robot; wearable human capture needs
-- the MoCap/wearable badge.
-- ---------------------------------------------------------------------
INSERT INTO skill_requirements (collection_type_id, agent_type_id, skill_id)
SELECT ct.item_id, ag.item_id, sk.item_id
FROM (VALUES
    ('egocentric', 'human', 'mocap_wearable'),
    ('kinematic',  'human', 'mocap_wearable'),

    ('egocentric',   'robo_dog', 'robo_dog_teleoperation'),
    ('kinematic',    'robo_dog', 'robo_dog_teleoperation'),
    ('human_guided', 'robo_dog', 'robo_dog_teleoperation'),
    ('human_guided', 'robo_dog', 'vr_haptic_controller'),

    ('egocentric',   'drone', 'drone_operation'),
    ('kinematic',    'drone', 'drone_operation'),
    ('human_guided', 'drone', 'drone_operation'),

    ('egocentric',   'industrial_arm', 'industrial_arm_operation'),
    ('kinematic',    'industrial_arm', 'industrial_arm_operation'),
    ('human_guided', 'industrial_arm', 'industrial_arm_operation'),
    ('human_guided', 'industrial_arm', 'kinesthetic_demonstration')
) AS v(ct, ag, sk)
JOIN taxonomy_items ct ON ct.kind = 'collection_type' AND ct.code = v.ct
JOIN taxonomy_items ag ON ag.kind = 'agent_type'      AND ag.code = v.ag
JOIN taxonomy_items sk ON sk.kind = 'skill'           AND sk.code = v.sk
ON CONFLICT (collection_type_id, agent_type_id, skill_id) DO NOTHING;


-- ---------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------
INSERT INTO app_settings (key, value)
VALUES ('task.estimated_time_minutes', '{"min": 2, "max": 15}'::jsonb)
ON CONFLICT (key) DO NOTHING;
