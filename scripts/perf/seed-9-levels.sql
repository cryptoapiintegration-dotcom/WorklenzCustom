-- Deterministic seed for 9-level subtask performance and E2E verification.
-- Expected psql variables:
--   :project_id  UUID of the target project
--   :user_id     UUID of the reporter / assignee user
--
-- Dataset:
--   - 300 active top-level tasks (first 20 are roots of 9-level chains)
--   - 20 active chains of 9 levels with 3 children per level (levels 2..9 -> 20 * 8 * 3 = 480 subtasks)
--   - 60 task assignments to :user_id (20 top-level + 40 subtasks across levels 2..9) for Home -> My tasks
--   - 1 archived 9-level chain (9 archived tasks) for archived-mode verification

\set ON_ERROR_STOP on

SELECT set_config('app.perf_project_id', :'project_id', false);
SELECT set_config('app.perf_user_id', :'user_id', false);

DO $$
DECLARE
  v_project_id UUID := current_setting('app.perf_project_id')::uuid;
  v_user_id UUID := current_setting('app.perf_user_id')::uuid;
  v_status_id UUID;
  v_priority_id UUID;
  v_project_member_id UUID;
  v_team_member_id UUID;
  v_sort_order INTEGER := 1;
  v_task_no BIGINT := 1;
  v_root_id UUID;
  v_parent_id UUID;
  v_child_id UUID;
  v_next_parent_id UUID;
  v_chain INTEGER;
  v_level INTEGER;
  v_child INTEGER;
  v_idx INTEGER;
  v_hex TEXT;
BEGIN
  SELECT id INTO v_status_id
  FROM task_statuses
  WHERE project_id = v_project_id
  ORDER BY sort_order ASC, id ASC
  LIMIT 1;

  IF v_status_id IS NULL THEN
    RAISE EXCEPTION 'No task_statuses found for project %', v_project_id;
  END IF;

  SELECT id INTO v_priority_id
  FROM task_priorities
  ORDER BY value ASC
  LIMIT 1;

  IF v_priority_id IS NULL THEN
    RAISE EXCEPTION 'No task_priorities found';
  END IF;

  SELECT pm.id, pm.team_member_id
  INTO v_project_member_id, v_team_member_id
  FROM project_members pm
  JOIN team_members tm ON tm.id = pm.team_member_id
  WHERE pm.project_id = v_project_id AND tm.user_id = v_user_id
  LIMIT 1;

  IF v_project_member_id IS NULL THEN
    RAISE EXCEPTION 'User % is not a member of project %', v_user_id, v_project_id;
  END IF;

  -- Mark benchmark user onboarding complete so browser navigation goes directly to /worklenz/projects/:id
  UPDATE users SET setup_completed = TRUE WHERE id = v_user_id;

  -- Clean any existing tasks in this benchmark project
  DELETE FROM tasks WHERE project_id = v_project_id;

  -- 1) 20 chains of 9 levels with 3 children per level
  FOR v_chain IN 1..20 LOOP
    v_hex := md5('perf-chain-' || v_chain || '-L1');
    v_root_id := (substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-4' || substr(v_hex, 14, 3) || '-8' || substr(v_hex, 18, 3) || '-' || substr(v_hex, 21, 12))::uuid;
    INSERT INTO tasks (
      id, name, project_id, status_id, priority_id, reporter_id,
      parent_task_id, task_no, sort_order, status_sort_order,
      priority_sort_order, phase_sort_order, archived
    ) VALUES (
      v_root_id,
      format('Chain %s - L1', lpad(v_chain::text, 2, '0')),
      v_project_id, v_status_id, v_priority_id, v_user_id,
      NULL, v_task_no, v_sort_order, v_sort_order,
      v_sort_order, v_sort_order, FALSE
    );
    v_task_no := v_task_no + 1;
    v_sort_order := v_sort_order + 1;

    -- Assign every chain root to the user for Home -> My tasks
    INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
    VALUES (v_root_id, v_project_member_id, v_team_member_id, v_user_id);

    v_parent_id := v_root_id;

    FOR v_level IN 2..9 LOOP
      v_next_parent_id := NULL;
      FOR v_child IN 1..3 LOOP
        v_hex := md5('perf-chain-' || v_chain || '-L' || v_level || '-C' || v_child);
        v_child_id := (substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-4' || substr(v_hex, 14, 3) || '-8' || substr(v_hex, 18, 3) || '-' || substr(v_hex, 21, 12))::uuid;
        INSERT INTO tasks (
          id, name, project_id, status_id, priority_id, reporter_id,
          parent_task_id, task_no, sort_order, status_sort_order,
          priority_sort_order, phase_sort_order, archived
        ) VALUES (
          v_child_id,
          format('Chain %s - L%s - %s', lpad(v_chain::text, 2, '0'), v_level, v_child),
          v_project_id, v_status_id, v_priority_id, v_user_id,
          v_parent_id, v_task_no, v_sort_order, v_sort_order,
          v_sort_order, v_sort_order, FALSE
        );
        v_task_no := v_task_no + 1;
        v_sort_order := v_sort_order + 1;

        IF v_child = 1 THEN
          v_next_parent_id := v_child_id;
          -- Assign deep subtasks from the first 5 chains (5 * 8 = 40 subtasks)
          IF v_chain <= 5 THEN
            INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by)
            VALUES (v_child_id, v_project_member_id, v_team_member_id, v_user_id);
          END IF;
        END IF;
      END LOOP;
      v_parent_id := v_next_parent_id;
    END LOOP;
  END LOOP;

  -- 2) Remaining 280 top-level tasks (total 300 top-level active tasks)
  FOR v_idx IN 21..300 LOOP
    v_hex := md5('perf-top-' || v_idx);
    v_root_id := (substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-4' || substr(v_hex, 14, 3) || '-8' || substr(v_hex, 18, 3) || '-' || substr(v_hex, 21, 12))::uuid;
    INSERT INTO tasks (
      id, name, project_id, status_id, priority_id, reporter_id,
      parent_task_id, task_no, sort_order, status_sort_order,
      priority_sort_order, phase_sort_order, archived
    ) VALUES (
      v_root_id,
      format('Top Task %s', lpad(v_idx::text, 3, '0')),
      v_project_id, v_status_id, v_priority_id, v_user_id,
      NULL, v_task_no, v_sort_order, v_sort_order,
      v_sort_order, v_sort_order, FALSE
    );
    v_task_no := v_task_no + 1;
    v_sort_order := v_sort_order + 1;
  END LOOP;

  -- 3) 1 archived 9-level chain for archived-mode verification
  v_parent_id := NULL;
  FOR v_level IN 1..9 LOOP
    v_hex := md5('perf-archived-L' || v_level);
    v_child_id := (substr(v_hex, 1, 8) || '-' || substr(v_hex, 9, 4) || '-4' || substr(v_hex, 14, 3) || '-8' || substr(v_hex, 18, 3) || '-' || substr(v_hex, 21, 12))::uuid;
    INSERT INTO tasks (
      id, name, project_id, status_id, priority_id, reporter_id,
      parent_task_id, task_no, sort_order, status_sort_order,
      priority_sort_order, phase_sort_order, archived
    ) VALUES (
      v_child_id,
      format('Archived Chain - L%s', v_level),
      v_project_id, v_status_id, v_priority_id, v_user_id,
      v_parent_id, v_task_no, v_sort_order, v_sort_order,
      v_sort_order, v_sort_order, TRUE
    );
    v_task_no := v_task_no + 1;
    v_sort_order := v_sort_order + 1;
    v_parent_id := v_child_id;
  END LOOP;
END $$;

ANALYZE tasks;
ANALYZE tasks_assignees;
