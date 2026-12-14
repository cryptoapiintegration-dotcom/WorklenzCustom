'use strict';

/**
 * Migration (PR 2): Update analytics, digest, and reporting SQL functions
 * to exclude Cancelled tasks from overdue, WIP, and total task denominators
 * while preserving Closed tasks in completed metrics.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
CREATE OR REPLACE FUNCTION get_daily_digest_overdue(_user_id uuid) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;
BEGIN
    SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
    INTO _result
    FROM (
             --
             SELECT id,
                    name,
                    (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(r))), '[]'::JSON) AS projects
                     FROM (
                              --
                              SELECT id,
                                     name,
                                     (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(r))), '[]'::JSON) AS tasks
                                      FROM (
                                               --
                                               SELECT t.id,
                                                      t.name,
                                                      (SELECT STRING_AGG(DISTINCT
                                                                         (SELECT name
                                                                          FROM team_member_info_view
                                                                          WHERE team_member_id = tasks_assignees.team_member_id),
                                                                         ', ')
                                                       FROM tasks_assignees
                                                       WHERE task_id = t.id) AS members
                                               FROM tasks_assignees
                                                        INNER JOIN tasks t ON tasks_assignees.task_id = t.id
                                                        INNER JOIN team_members tm ON tasks_assignees.team_member_id = tm.id
                                               WHERE tm.user_id = _user_id
                                                 AND t.project_id = projects.id
                                                 AND t.end_date IS NOT NULL
                                                 AND t.end_date < CURRENT_DATE
                                                 AND EXISTS(SELECT id
                                                            FROM task_statuses
                                                            WHERE id = t.status_id
                                                              AND category_id IN
                                                                  (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                                               LIMIT 10
                                               --
                                           ) r)
                              FROM projects
                              WHERE projects.team_id IN
                                    (SELECT team_id
                                     FROM team_members
                                     WHERE user_id = _user_id
                                       AND team_members.team_id = teams.id)
                              --
                          ) r)
             FROM teams
             WHERE (SELECT daily_digest_enabled
                    FROM notification_settings
                    WHERE team_id = teams.id
                      AND user_id = _user_id) IS TRUE
               AND EXISTS(SELECT 1
                          FROM team_members
                          WHERE team_id = teams.id
                            AND team_members.user_id = _user_id)
             --
         ) rec;

    RETURN _result;
END
$$;

CREATE OR REPLACE FUNCTION get_my_tasks(_team_id uuid, _user_id uuid, _size numeric, _offset numeric, _filter text) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;
BEGIN
    -- _filter = '0' is tasks due today
    IF _filter = '0'
    THEN
        SELECT ROW_TO_JSON(rec)
        INTO _result
        FROM (SELECT COUNT(*) AS total,
                     (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
                      FROM (SELECT t.id,
                                   t.name,
                                   t.project_id,
                                   t.status_id,
                                   t.start_date,
                                   t.end_date,
                                   t.created_at,
                                   p.team_id,
                                   p.name AS project_name,
                                   p.color_code AS project_color,
                                   (SELECT name FROM task_statuses WHERE id = t.status_id) AS status,
                                   (SELECT color_code
                                    FROM sys_task_status_categories
                                    WHERE id = (SELECT category_id FROM task_statuses WHERE id = t.status_id)) AS status_color,
                                   TRUE AS is_task
                            FROM tasks t
                                     CROSS JOIN projects p
                            WHERE t.project_id = p.id
                              AND t.archived IS FALSE
                              AND t.end_date::DATE = CURRENT_DATE::DATE
                              AND t.status_id NOT IN (SELECT id
                                                      FROM task_statuses
                                                      WHERE category_id NOT IN
                                                            (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                              AND t.id IN
                                  (SELECT task_id
                                   FROM tasks_assignees
                                   WHERE team_member_id = (SELECT id
                                                           FROM team_members
                                                           WHERE user_id = _user_id
                                                             AND team_id = _team_id))
                            ORDER BY p.updated_at, created_at
                            LIMIT _size OFFSET _offset) rec) AS data
              FROM tasks t
                       CROSS JOIN projects p
              WHERE t.project_id = p.id
                AND t.archived IS FALSE
                AND t.end_date::DATE = CURRENT_DATE::DATE
                AND t.status_id NOT IN (SELECT id
                                        FROM task_statuses
                                        WHERE category_id NOT IN
                                              (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                AND t.id IN
                    (SELECT task_id
                     FROM tasks_assignees
                     WHERE team_member_id = (SELECT id
                                             FROM team_members
                                             WHERE user_id = _user_id
                                               AND team_id = _team_id))) rec;
        RETURN _result;
    END IF;

    -- _filter = '1' is upcoming tasks
    IF _filter = '1'
    THEN
        SELECT ROW_TO_JSON(rec)
        INTO _result
        FROM (SELECT COUNT(*) AS total,
                     (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
                      FROM (SELECT t.id,
                                   t.name,
                                   t.project_id,
                                   t.status_id,
                                   t.start_date,
                                   t.end_date,
                                   t.created_at,
                                   p.team_id,
                                   p.name AS project_name,
                                   p.color_code AS project_color,
                                   (SELECT name FROM task_statuses WHERE id = t.status_id) AS status,
                                   (SELECT color_code
                                    FROM sys_task_status_categories
                                    WHERE id = (SELECT category_id FROM task_statuses WHERE id = t.status_id)) AS status_color,
                                   TRUE AS is_task
                            FROM tasks t
                                     CROSS JOIN projects p
                            WHERE t.project_id = p.id
                              AND t.archived IS FALSE
                              AND t.end_date::DATE > CURRENT_DATE::DATE
                              AND t.status_id NOT IN (SELECT id
                                                      FROM task_statuses
                                                      WHERE category_id NOT IN
                                                            (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                              AND t.id IN
                                  (SELECT task_id
                                   FROM tasks_assignees
                                   WHERE team_member_id = (SELECT id
                                                           FROM team_members
                                                           WHERE user_id = _user_id
                                                             AND team_id = _team_id))
                            ORDER BY p.updated_at, created_at
                            LIMIT _size OFFSET _offset) rec) AS data
              FROM tasks t
                       CROSS JOIN projects p
              WHERE t.project_id = p.id
                AND t.archived IS FALSE
                AND t.end_date::DATE > CURRENT_DATE::DATE
                AND t.status_id NOT IN (SELECT id
                                        FROM task_statuses
                                        WHERE category_id NOT IN
                                              (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                AND t.id IN
                    (SELECT task_id
                     FROM tasks_assignees
                     WHERE team_member_id = (SELECT id
                                             FROM team_members
                                             WHERE user_id = _user_id
                                               AND team_id = _team_id))) rec;
        RETURN _result;
    END IF;

    -- _filter = '2' is overdue tasks
    IF _filter = '2'
    THEN
        SELECT ROW_TO_JSON(rec)
        INTO _result
        FROM (SELECT COUNT(*) AS total,
                     (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
                      FROM (SELECT t.id,
                                   t.name,
                                   t.project_id,
                                   t.status_id,
                                   t.start_date,
                                   t.end_date,
                                   t.created_at,
                                   p.team_id,
                                   p.name AS project_name,
                                   p.color_code AS project_color,
                                   (SELECT name FROM task_statuses WHERE id = t.status_id) AS status,
                                   (SELECT color_code
                                    FROM sys_task_status_categories
                                    WHERE id = (SELECT category_id FROM task_statuses WHERE id = t.status_id)) AS status_color,
                                   TRUE AS is_task
                            FROM tasks t
                                     CROSS JOIN projects p
                            WHERE t.project_id = p.id
                              AND t.archived IS FALSE
                              AND t.end_date::DATE < CURRENT_DATE::DATE
                              AND t.status_id NOT IN (SELECT id
                                                      FROM task_statuses
                                                      WHERE category_id NOT IN
                                                            (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                              AND t.id IN
                                  (SELECT task_id
                                   FROM tasks_assignees
                                   WHERE team_member_id = (SELECT id
                                                           FROM team_members
                                                           WHERE user_id = _user_id
                                                             AND team_id = _team_id))
                            ORDER BY p.updated_at, created_at
                            LIMIT _size OFFSET _offset) rec) AS data
              FROM tasks t
                       CROSS JOIN projects p
              WHERE t.project_id = p.id
                AND t.archived IS FALSE
                AND t.end_date::DATE < CURRENT_DATE::DATE
                AND t.status_id NOT IN (SELECT id
                                        FROM task_statuses
                                        WHERE category_id NOT IN
                                              (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                AND t.id IN
                    (SELECT task_id
                     FROM tasks_assignees
                     WHERE team_member_id = (SELECT id
                                             FROM team_members
                                             WHERE user_id = _user_id
                                               AND team_id = _team_id))) rec;
        RETURN _result;
    END IF;

    -- _filter = '3' is todo list
    IF _filter = '3'
    THEN
        SELECT ROW_TO_JSON(rec)
        INTO _result
        FROM (SELECT COUNT(*) AS total,
                     (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
                      FROM (SELECT id, name, created_at, color_code, done
                            FROM personal_todo_list
                            WHERE user_id = _user_id
                            ORDER BY updated_at, created_at
                            LIMIT _size OFFSET _offset) rec) AS data) rec;
        RETURN _result;
    END IF;

END;
$$;

CREATE OR REPLACE FUNCTION get_reporting_member_current_doing_tasks(_team_member_id uuid, _user_id uuid, _include_archived boolean, _limit numeric, _offset numeric) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;

BEGIN
    SELECT ROW_TO_JSON(rec)
    INTO _result
    FROM (SELECT COUNT(*) AS total,
                 (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
                  FROM ((SELECT t.id,
                                t.name AS task,
                                p.name AS project,
                                p.id AS project_id,
                                (SELECT name FROM teams WHERE id = p.team_id) AS team_name,
                                (SELECT name
                                 FROM task_statuses
                                 WHERE id = t.status_id) AS status,
                                (SELECT color_code
                                 FROM sys_task_status_categories
                                 WHERE id =
                                       (SELECT category_id FROM task_statuses WHERE id = t.status_id)) AS status_color,
                                t.end_date,
                                t.updated_at AS last_updated
                         FROM tasks t
                                  LEFT JOIN tasks_assignees ta ON t.id = ta.task_id
                                  LEFT JOIN projects p ON t.project_id = p.id
                         WHERE ta.team_member_id = _team_member_id
                           AND p.team_id IN (SELECT team_id
                                             FROM team_members
                                             WHERE user_id = _user_id
                                               AND role_id IN (SELECT id
                                                               FROM roles
                                                               WHERE (admin_role IS TRUE OR owner IS TRUE)))
                           AND CASE
                                   WHEN (_include_archived IS TRUE) THEN team_id IS NOT NULL
                                   ELSE NOT EXISTS(SELECT project_id
                                                   FROM archived_projects
                                                   WHERE project_id = p.id) END
                           AND t.status_id IN
                               (SELECT id
                                FROM task_statuses
                                WHERE category_id IN
                                      (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                         ORDER BY end_date DESC
                         LIMIT _limit OFFSET _offset)) rec) AS data
          FROM tasks t
                   LEFT JOIN tasks_assignees ta ON t.id = ta.task_id
                   LEFT JOIN projects p ON t.project_id = p.id
          WHERE ta.team_member_id = _team_member_id
            AND p.team_id IN (SELECT team_id
                              FROM team_members
                              WHERE user_id = _user_id
                                AND role_id IN (SELECT id
                                                FROM roles
                                                WHERE (admin_role IS TRUE OR owner IS TRUE)))
            AND CASE
                    WHEN (_include_archived IS TRUE) THEN team_id IS NOT NULL
                    ELSE NOT EXISTS(SELECT project_id
                                    FROM archived_projects
                                    WHERE project_id = p.id) END
            AND t.status_id IN
                (SELECT id
                 FROM task_statuses
                 WHERE category_id IN
                       (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))) rec;
    RETURN _result;
END;
$$;

CREATE OR REPLACE FUNCTION get_reporting_member_overdue_tasks(_team_member_id uuid, _user_id uuid, _include_archived boolean, _limit numeric, _offset numeric) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;

BEGIN
    SELECT ROW_TO_JSON(rec)
    INTO _result
    FROM (SELECT COUNT(*) AS total,
                 (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
                  FROM ((SELECT t.id,
                                t.name AS task,
                                p.name AS project,
                                p.id AS project_id,
                                (SELECT name FROM teams WHERE id = p.team_id) AS team_name,
                                (SELECT name
                                 FROM task_statuses
                                 WHERE id = t.status_id) AS status,
                                (SELECT color_code
                                 FROM sys_task_status_categories
                                 WHERE id =
                                       (SELECT category_id FROM task_statuses WHERE id = t.status_id)) AS status_color,
                                t.end_date,
                                t.updated_at AS last_updated,
                                t.end_date AS due_date
                         FROM tasks t
                                  LEFT JOIN tasks_assignees ta ON t.id = ta.task_id
                                  LEFT JOIN projects p ON t.project_id = p.id
                         WHERE ta.team_member_id = _team_member_id
                           AND p.team_id IN (SELECT team_id
                                             FROM team_members
                                             WHERE user_id = _user_id
                                               AND role_id IN (SELECT id
                                                               FROM roles
                                                               WHERE (admin_role IS TRUE OR owner IS TRUE)))
                           AND CASE
                                   WHEN (_include_archived IS TRUE) THEN team_id IS NOT NULL
                                   ELSE NOT EXISTS(SELECT project_id
                                                   FROM archived_projects
                                                   WHERE project_id = p.id) END
                           AND t.status_id IN
                               (SELECT id
                                FROM task_statuses
                                WHERE category_id IN
                                      (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                           AND t.end_date::DATE < NOW()::DATE
                         ORDER BY end_date DESC
                         LIMIT _limit OFFSET _offset)) rec) AS data
          FROM tasks t
                   LEFT JOIN tasks_assignees ta ON t.id = ta.task_id
                   LEFT JOIN projects p ON t.project_id = p.id
          WHERE ta.team_member_id = _team_member_id
            AND p.team_id IN (SELECT team_id
                              FROM team_members
                              WHERE user_id = _user_id
                                AND role_id IN (SELECT id
                                                FROM roles
                                                WHERE (admin_role IS TRUE OR owner IS TRUE)))
            AND CASE
                    WHEN (_include_archived IS TRUE) THEN team_id IS NOT NULL
                    ELSE NOT EXISTS(SELECT project_id
                                    FROM archived_projects
                                    WHERE project_id = p.id) END
            AND t.status_id IN
                (SELECT id
                 FROM task_statuses
                 WHERE category_id IN
                       (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
            AND t.end_date::DATE < NOW()::DATE) rec;
    RETURN _result;
END;
$$;

CREATE OR REPLACE FUNCTION get_reporting_members_stats(_team_member_id uuid, _include_archived boolean, _user_id uuid) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;
    _teams  UUID[];

BEGIN
    -- SELECT the team_id to select into the _teams variable so the function doesn't have to run it multiple times
    SELECT ARRAY_AGG(team_id)
    INTO _teams
    FROM team_members
    WHERE user_id = _user_id
      AND role_id IN (SELECT id
                      FROM roles
                      WHERE (admin_role IS TRUE OR owner IS TRUE));
    /*
    ##### id IN (SELECT UNNEST(_teams)) #####

    the above piece of query is added to all the queries below to ensure that the statistics that are shown are related
    to the teams that the user is either an admin or owner of the team
    */

    SELECT COALESCE(ROW_TO_JSON(rec), '[]'::JSON)
    INTO _result
    FROM ((SELECT (SELECT name FROM team_member_info_view WHERE team_member_id = _team_member_id),

                  -- get total teams that the user is added to
                  (SELECT COUNT(*)
                   FROM teams
                   WHERE id IN (SELECT team_id
                                FROM team_members
                                WHERE team_members.user_id =
                                      (SELECT user_id
                                       FROM team_members
                                       WHERE id = _team_member_id))
                     AND id IN (SELECT UNNEST(_teams))) AS total_teams,

                  -- select total projects the user is added to
                  (SELECT COUNT(*)
                   FROM project_members
                            LEFT JOIN projects p ON project_members.project_id = p.id
                   WHERE team_member_id IN (SELECT id
                                            FROM team_members
                                            WHERE user_id =
                                                  (SELECT user_id FROM team_members WHERE id = _team_member_id))

                     -- check if the team is a team that the user is either an admin or owner
                     AND p.team_id IN (SELECT UNNEST(_teams))
                     AND p.team_id IN (SELECT team_id
                                       FROM projects
                                       WHERE id IN (SELECT project_id
                                                    FROM tasks
                                                    WHERE id IN (SELECT task_id
                                                                 FROM tasks_assignees
                                                                 WHERE tasks.id = tasks_assignees.task_id
                                                                   AND team_member_id IN
                                                                       (SELECT id
                                                                        FROM team_members
                                                                        WHERE user_id = (SELECT user_id
                                                                                         FROM team_members
                                                                                         WHERE id = _team_member_id)))))
                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN project_members.project_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = project_members.project_id) END) AS project_members,

                  -- select the total number of seconds estimated for the tasks that the user is assigned to
                  (SELECT SUM(total_minutes * 60)
                   FROM tasks
                            LEFT JOIN projects p ON tasks.project_id = p.id
                   WHERE EXISTS(SELECT 1
                                FROM tasks_assignees
                                WHERE tasks.id = tasks_assignees.task_id
                                  AND team_member_id IN
                                      (SELECT id
                                       FROM team_members
                                       WHERE user_id = _user_id))

                     -- check if the team is a team that the user is either an admin or owner
                     AND p.team_id IN (SELECT UNNEST(_teams))
                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN tasks.project_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = tasks.project_id) END) AS total_estimated,

                  -- select the total logged time for the tasks that the user is assigned to
                  (SELECT SUM(time_spent)
                   FROM tasks
                            LEFT JOIN task_work_log twl ON tasks.id = twl.task_id
                            LEFT JOIN projects p ON tasks.project_id = p.id
                   WHERE EXISTS(SELECT 1
                                FROM tasks_assignees
                                WHERE tasks.id = tasks_assignees.task_id
                                  AND team_member_id IN
                                      (SELECT id
                                       FROM team_members
                                       WHERE user_id = _user_id))

                     -- check if the team is a team that the user is either an admin or owner
                     AND p.team_id IN (SELECT UNNEST(_teams))

                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN tasks.project_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = tasks.project_id) END) AS total_logged,

                  -- select the total tasks that the user is assigned to
                  (SELECT COUNT(*)
                   FROM tasks
                            LEFT JOIN projects p ON tasks.project_id = p.id
                   WHERE EXISTS(SELECT 1
                                FROM tasks_assignees
                                WHERE tasks.id = tasks_assignees.task_id
                                  AND team_member_id IN
                                      (SELECT id
                                       FROM team_members
                                       WHERE user_id = _user_id))

                     -- check if the team is a team that the user is either an admin or owner
                     AND p.team_id IN (SELECT UNNEST(_teams))

                     AND tasks.status_id NOT IN
                         (SELECT id
                          FROM task_statuses
                          WHERE category_id IN
                                (SELECT id FROM sys_task_status_categories WHERE is_cancelled IS TRUE))

                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN tasks.project_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = tasks.project_id) END) AS total_tasks,

                  -- select the total tasks that the user has completed
                  (SELECT COUNT(*)
                   FROM tasks
                            LEFT JOIN projects p ON tasks.project_id = p.id

                   WHERE EXISTS(SELECT 1
                                FROM tasks_assignees
                                WHERE tasks.id = tasks_assignees.task_id
                                  AND team_member_id IN
                                      (SELECT id
                                       FROM team_members
                                       WHERE user_id = _user_id))

                     -- check if the team is a team that the user is either an admin or owner
                     AND p.team_id IN (SELECT UNNEST(_teams))

                     AND tasks.status_id IN
                         (SELECT id
                          FROM task_statuses
                          WHERE category_id IN
                                (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE))
                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN tasks.project_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = tasks.project_id) END) AS total_tasks_completed,

                  -- select the total tasks that are overdue
                  (SELECT COUNT(*)
                   FROM tasks
                            LEFT JOIN projects p ON tasks.project_id = p.id

                   WHERE EXISTS(SELECT 1
                                FROM tasks_assignees
                                WHERE tasks.id = tasks_assignees.task_id
                                  AND team_member_id IN
                                      (SELECT id
                                       FROM team_members
                                       WHERE user_id = _user_id))

                     -- check if the team is a team that the user is either an admin or owner
                     AND p.team_id IN (SELECT UNNEST(_teams))

                     AND tasks.end_date::DATE < NOW()::DATE
                     AND tasks.status_id IN
                         (SELECT id
                          FROM task_statuses
                          WHERE category_id IN
                                (SELECT id FROM sys_task_status_categories WHERE is_done IS FALSE AND is_cancelled IS FALSE))
                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN tasks.project_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = tasks.project_id) END) AS overdue_tasks)) rec;
    RETURN _result;

END;
$$;

CREATE OR REPLACE FUNCTION get_reporting_projects_stats(_user_id uuid, _include_archived boolean) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;
    _teams  UUID[];

BEGIN
    -- SELECT the team_id to select into the _teams variable so the function doesn't have to run it multiple times
    SELECT ARRAY_AGG(team_id)
    INTO _teams
    FROM team_members
    WHERE user_id = _user_id
      AND role_id IN (SELECT id
                      FROM roles
                      WHERE (admin_role IS TRUE OR owner IS TRUE));

    SELECT COALESCE(ROW_TO_JSON(rec), '[]'::JSON)
    INTO _result
    FROM ((SELECT (SELECT COUNT(*)
                   FROM projects
                   WHERE team_id IN (SELECT UNNEST(_teams))
                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN team_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = projects.id) END
                     AND status_id IN (SELECT ID
                                       FROM sys_project_statuses
                                       WHERE sys_project_statuses.name NOT IN ('Completed', 'Cancelled'))) AS active_projects,
                  (SELECT COUNT(*)
                   FROM projects
                   WHERE team_id IN (SELECT UNNEST(_teams))
                     AND end_date::DATE < NOW()::DATE
                     AND CASE
                             WHEN (_include_archived IS TRUE) THEN team_id IS NOT NULL
                             ELSE NOT EXISTS(SELECT project_id
                                             FROM archived_projects
                                             WHERE project_id = projects.id) END) AS overdue_projects,
                  (SELECT SUM(time_spent)
                   FROM task_work_log
                   WHERE task_id IN (SELECT id
                                     FROM tasks
                                     WHERE project_id IN (SELECT id
                                                          FROM projects
                                                          WHERE team_id IN (SELECT UNNEST(_teams))
                                                            AND CASE
                                                                    WHEN (_include_archived IS TRUE)
                                                                        THEN team_id IS NOT NULL
                                                                    ELSE NOT EXISTS(SELECT project_id
                                                                                    FROM archived_projects
                                                                                    WHERE project_id = projects.id
                                                                                      AND user_id = _user_id) END)))::INT AS total_logged,
                  (SELECT SUM(total_minutes * 60)
                   FROM tasks
                   WHERE project_id IN (SELECT id
                                        FROM projects
                                        WHERE team_id IN (SELECT UNNEST(_teams))
                                          AND CASE
                                                  WHEN (TRUE IS TRUE) THEN team_id IS NOT NULL
                                                  ELSE NOT EXISTS(SELECT project_id
                                                                  FROM archived_projects
                                                                  WHERE project_id = projects.id
                                                                    AND user_id = _user_id) END))::INT AS total_estimated,
                  (SELECT COUNT(*)
                   FROM tasks
                   WHERE archived IS FALSE
                     AND is_cancelled(tasks.status_id, tasks.project_id) IS NOT TRUE
                     AND project_id IN (SELECT id
                                        FROM projects
                                        WHERE team_id IN (SELECT UNNEST(_teams))
                                          AND CASE
                                                  WHEN (TRUE IS TRUE) THEN team_id IS NOT NULL
                                                  ELSE NOT EXISTS(SELECT project_id
                                                                  FROM archived_projects
                                                                  WHERE project_id = projects.id
                                                                    AND user_id = _user_id) END))::INT AS all_tasks_count,
                  (SELECT COUNT(*)
                   FROM tasks
                   WHERE archived IS FALSE
                     AND project_id IN (SELECT id
                                        FROM projects
                                        WHERE team_id IN (SELECT UNNEST(_teams))
                                          AND CASE
                                                  WHEN (TRUE IS TRUE) THEN team_id IS NOT NULL
                                                  ELSE NOT EXISTS(SELECT project_id
                                                                  FROM archived_projects
                                                                  WHERE project_id = projects.id
                                                                    AND user_id = _user_id) END)
                     AND status_id IN (SELECT id
                                       FROM task_statuses
                                       WHERE project_id = tasks.project_id
                                         AND category_id IN
                                             (SELECT id FROM sys_task_status_categories WHERE is_done IS TRUE)))::INT AS completed_tasks_count)) rec;
    RETURN _result;

END;
$$;

CREATE OR REPLACE FUNCTION get_tasks_by_project_member(_project_id uuid, _team_member_id uuid, _archived boolean) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _result JSON;
BEGIN
    SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(r))), '[]'::JSON)
    INTO _result
    FROM (SELECT id,
                 name,
                 status_id,
                 (SELECT name FROM task_statuses WHERE status_id = task_statuses.id) AS status,
                 start_date,
                 end_date,
                 completed_at,
                 total_minutes,
                 (SELECT color_code
                  FROM sys_task_status_categories
                  WHERE id = (SELECT category_id FROM task_statuses WHERE id = status_id)) AS status_color,
                 CASE
                     WHEN CURRENT_DATE::DATE > end_date::DATE
                         AND status_id NOT IN (SELECT id
                                               FROM task_statuses
                                               WHERE project_id = _project_id
                                                 AND category_id IN
                                                     (SELECT id
                                                      FROM sys_task_status_categories
                                                      WHERE sys_task_status_categories.is_done IS FALSE AND is_cancelled IS FALSE))
                         THEN FALSE
                     ELSE
                         CASE
                             WHEN CURRENT_DATE::DATE > end_date::DATE
                                 THEN TRUE
                             ELSE FALSE
                             END END AS is_overdue,
                 CASE
                     WHEN status_id
                         NOT IN (SELECT id
                                 FROM task_statuses
                                 WHERE project_id = _project_id
                                   AND category_id IN
                                       (SELECT id
                                        FROM sys_task_status_categories
                                        WHERE sys_task_status_categories.is_done IS FALSE AND is_cancelled IS FALSE))
                         THEN 0
                     ELSE
                         CASE
                             WHEN CURRENT_DATE::DATE > end_date::DATE
                                 THEN NOW()::DATE - end_date::DATE
                             ELSE 0
                             END END AS days_overdue,

                 (SELECT SUM(time_spent) FROM task_work_log WHERE task_id = tasks.id) - (total_minutes * 60) AS overlogged_time,

                 COALESCE(completed_at::DATE - end_date::DATE, 0) AS late_days
          FROM tasks
          WHERE project_id = _project_id
            AND CASE
                    WHEN (_archived IS TRUE) THEN project_id IS NOT NULL
                    ELSE archived IS FALSE END
            AND id IN
                (SELECT task_id FROM tasks_assignees WHERE team_member_id = _team_member_id)) r;
    RETURN _result;
END
$$;

CREATE OR REPLACE FUNCTION get_tasks_total_and_completed_counts(_task_id uuid) RETURNS json
    LANGUAGE plpgsql
AS
$$
DECLARE
    _total_tasks     INT;
    _total_completed INT;
BEGIN
    SELECT COUNT(*)
    FROM tasks
    WHERE (parent_task_id = _task_id OR id = _task_id)
      AND archived IS FALSE
      AND is_cancelled(tasks.status_id, tasks.project_id) IS NOT TRUE
    INTO _total_tasks;

    SELECT COUNT(*)
    FROM tasks_with_status_view tt
    WHERE (tt.parent_task_id = _task_id
        OR tt.task_id = _task_id)
      AND tt.is_done IS TRUE
    INTO _total_completed;

    RETURN JSON_BUILD_OBJECT(
        'total_tasks', _total_tasks,
        'total_completed', _total_completed
        );
END
$$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} _pgm */
exports.down = async (_pgm) => {
  // Non-destructive function body update; prior definitions are in git history.
};
