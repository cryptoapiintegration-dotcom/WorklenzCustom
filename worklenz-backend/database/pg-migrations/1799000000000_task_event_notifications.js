'use strict';

/**
 * Task event notifications.
 *
 * - create_task_comment no longer writes mention notifications: the application writes one row
 *   per recipient of a comment, with its comment_id.
 * - create_project_comment writes one PROJECT_COMMENT_MENTION row per mentioned user and none
 *   for the author.
 * - notify_task_assignment_update writes no bell row when users assign or unassign themselves.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION create_task_comment(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _task_id        UUID;
        _user_id        UUID;
        _team_member_id UUID;
        _comment_id     UUID;
        _user_name      TEXT;
        _task_name      TEXT;
        _mention_index  INT := 0;
        _mention        JSON;
    BEGIN
        _task_id = (_body ->> 'task_id')::UUID;
        _user_id = (_body ->> 'user_id')::UUID;

        SELECT name FROM users WHERE id = _user_id INTO _user_name;
        SELECT name FROM tasks WHERE id = _task_id INTO _task_name;

        SELECT id
        FROM team_members
        WHERE user_id = _user_id
          AND team_id = (_body ->> 'team_id')::UUID
        INTO _team_member_id;

        INSERT INTO task_comments (user_id, team_member_id, task_id)
        VALUES (_user_id, _team_member_id, _task_id)
        RETURNING id INTO _comment_id;

        INSERT INTO task_comment_contents (index, comment_id, text_content)
        VALUES (0, _comment_id, (_body ->> 'content')::TEXT);

        -- record mentions
        FOR _mention IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'mentions')::JSON)
            LOOP
                INSERT INTO task_comment_mentions (comment_id, mentioned_index, mentioned_by, informed_by)
                    VALUES (_comment_id, _mention_index, _user_id, (_mention ->> 'team_member_id')::UUID);
                _mention_index := _mention_index + 1;
            END LOOP;

        RETURN JSON_BUILD_OBJECT(
            'id', _comment_id,
            'content', (_body ->> 'content')::TEXT,
            'task_name', _task_name,
            'project_id', (SELECT project_id FROM tasks WHERE id = _task_id),
            'project_name', (SELECT name FROM projects WHERE id = (SELECT project_id FROM tasks WHERE id = _task_id)),
            'team_name', (SELECT name FROM teams WHERE id = (_body ->> 'team_id')::UUID)
            );
    END
    $$;
  `);

  pgm.sql(`
    CREATE OR REPLACE FUNCTION create_project_comment(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _project_id    UUID;
        _created_by    UUID;
        _comment_id    UUID;
        _team_id       UUID;
        _reply_to_id   UUID;
        _user_name     TEXT;
        _project_name  TEXT;
        _content       TEXT;
        _mention_index INT := 0;
        _mention       JSON;
        _mentioned_id  UUID;
        _is_repeated   BOOLEAN;
    BEGIN
        _project_id = (_body ->> 'project_id');
        _created_by = (_body ->> 'created_by');
        _content = (_body ->> 'content');
        _team_id = (_body ->> 'team_id');
        _reply_to_id = NULLIF((_body ->> 'reply_to_id'), '')::UUID;

        SELECT name FROM users WHERE id = _created_by LIMIT 1 INTO _user_name;
        SELECT name FROM projects WHERE id = _project_id INTO _project_name;

        INSERT INTO project_comments (content, created_by, project_id, reply_to_id)
        VALUES (_content, _created_by, _project_id, _reply_to_id)
        RETURNING id INTO _comment_id;

        FOR _mention IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'mentions')::JSON)
            LOOP
                _mentioned_id := (_mention ->> 'id')::UUID;
                _is_repeated := EXISTS(SELECT 1 FROM project_comment_mentions
                                       WHERE comment_id = _comment_id AND informed_by = _mentioned_id);

                INSERT INTO project_comment_mentions (comment_id, mentioned_index, mentioned_by, informed_by)
                VALUES (_comment_id, _mention_index, _created_by, _mentioned_id);

                -- One row per recipient, none for the author.
                IF _mentioned_id IS DISTINCT FROM _created_by AND NOT _is_repeated THEN
                    PERFORM create_notification(
                            (SELECT id FROM users WHERE id = _mentioned_id),
                            (_team_id)::UUID,
                            null,
                            (_project_id)::UUID,
                            CONCAT('<b>', escape_html(_user_name), '</b> has mentioned you in a comment on <b>', escape_html(_project_name), '</b>'),
                            'notifications.mentionedInProjectComment',
                            JSONB_BUILD_OBJECT('user', _user_name, 'project', _project_name),
                            'PROJECT_COMMENT_MENTION'
                        );
                END IF;
                _mention_index := _mention_index + 1;

            END LOOP;

        RETURN JSON_BUILD_OBJECT(
                'id', (_comment_id)::UUID,
                'content', (_content)::TEXT,
                'user_id', (_created_by)::UUID,
                'created_by', (_user_name)::TEXT,
                'avatar_url', (SELECT avatar_url FROM users WHERE id = _created_by),
                'created_at', (SELECT created_at FROM project_comments WHERE id = _comment_id),
                'updated_at', (SELECT updated_at FROM project_comments WHERE id = _comment_id),
                'reply_to_id', (_reply_to_id)::UUID,
                'mentions', (SELECT COALESCE(JSON_AGG(rec), '[]'::JSON)
                            FROM (SELECT u.name  AS user_name,
                                         u.email AS user_email
                                  FROM project_comment_mentions pcm
                                        LEFT JOIN users u ON pcm.informed_by = u.id
                                  WHERE pcm.comment_id = _comment_id) rec),
                'project_name', (_project_name)::TEXT,
                'team_name', (SELECT name FROM teams WHERE id = (_team_id)::UUID)
            );
    END
    $$;
  `);

  pgm.sql(`
    CREATE OR REPLACE FUNCTION notify_task_assignment_update(
      _type text,
      _reporter_id uuid,
      _task_id uuid,
      _user_id uuid,
      _team_id uuid
    ) RETURNS json
    LANGUAGE plpgsql
    AS $$
    DECLARE
        _reporter_name         TEXT;
        _task_name             TEXT;
        _message               TEXT;
        _project_id            UUID;
        _message_key           TEXT;
        _message_params        JSONB;
        _notification_type_key TEXT;
    BEGIN
        IF (_reporter_id IS NOT NULL AND _task_id IS NOT NULL AND _user_id IS NOT NULL) THEN
            SELECT project_id FROM tasks WHERE id = _task_id INTO _project_id;
            SELECT team_id FROM projects WHERE id = _project_id INTO _team_id;

            INSERT INTO task_updates (type, reporter_id, task_id, user_id, team_id, project_id)
            VALUES (_type, _reporter_id, _task_id, _user_id, _team_id, (SELECT project_id FROM tasks WHERE id = _task_id));

            SELECT name FROM users WHERE id = _reporter_id INTO _reporter_name;
            SELECT name FROM tasks WHERE id = _task_id INTO _task_name;

            IF (_type = 'ASSIGN') THEN
                _message = CONCAT('<b>', _reporter_name, '</b> has assigned you to <b>', _task_name, '</b>');
                _message_key = 'notifications.taskAssigned';
                _notification_type_key = 'TASK_ASSIGNMENT';
            ELSE
                _message = CONCAT('<b>', _reporter_name, '</b> has removed you from <b>', _task_name, '</b>');
                _message_key = 'notifications.taskRemoved';
                _notification_type_key = 'TASK_UNASSIGN';
            END IF;

            _message_params = JSONB_BUILD_OBJECT('reporter', _reporter_name, 'task', _task_name);

            -- The actor never receives a bell row for their own action.
            IF _reporter_id IS DISTINCT FROM _user_id THEN
                PERFORM create_notification(
                    _user_id, _team_id, _task_id, _project_id, _message,
                    _message_key, _message_params, _notification_type_key
                );
            END IF;

            RETURN JSON_BUILD_OBJECT(
                'receiver_socket_id', (SELECT socket_id FROM users WHERE id = _user_id),
                'team', (SELECT name FROM teams WHERE id = _team_id),
                'team_id', _team_id,
                'project', (SELECT name FROM projects WHERE id = _project_id),
                'project_color', (SELECT color_code FROM projects WHERE id = _project_id),
                'project_id', _project_id,
                'task_id', _task_id,
                'message', _message,
                'message_key', _message_key,
                'message_params', _message_params,
                'notification_type_key', _notification_type_key
            );
        END IF;

        RETURN NULL;
    END
    $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION create_task_comment(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _task_id        UUID;
        _user_id        UUID;
        _team_member_id UUID;
        _comment_id     UUID;
        _user_name      TEXT;
        _task_name      TEXT;
        _mention_index  INT := 0;
        _mention        JSON;
    BEGIN
        _task_id = (_body ->> 'task_id')::UUID;
        _user_id = (_body ->> 'user_id')::UUID;

        SELECT name FROM users WHERE id = _user_id INTO _user_name;
        SELECT name FROM tasks WHERE id = _task_id INTO _task_name;

        SELECT id
        FROM team_members
        WHERE user_id = _user_id
          AND team_id = (_body ->> 'team_id')::UUID
        INTO _team_member_id;

        INSERT INTO task_comments (user_id, team_member_id, task_id)
        VALUES (_user_id, _team_member_id, _task_id)
        RETURNING id INTO _comment_id;

        INSERT INTO task_comment_contents (index, comment_id, text_content)
        VALUES (0, _comment_id, (_body ->> 'content')::TEXT);

        -- notify mentions
        FOR _mention IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'mentions')::JSON)
            LOOP
                INSERT INTO task_comment_mentions (comment_id, mentioned_index, mentioned_by, informed_by)
                    VALUES (_comment_id, _mention_index, _user_id, (_mention ->> 'team_member_id')::UUID);
                PERFORM create_notification(
                    (SELECT user_id FROM team_members WHERE id = TRIM(BOTH '"' FROM (_mention ->> 'team_member_id'))::UUID),
                    (_body ->> 'team_id')::UUID,
                    _task_id,
                    (SELECT project_id FROM tasks WHERE id = _task_id),
                    CONCAT('<b>', escape_html(_user_name), '</b> has mentioned you in a comment on <b>', escape_html(_task_name), '</b>'),
                    'notifications.mentionedInComment',
                    JSONB_BUILD_OBJECT('user', _user_name, 'task', _task_name),
                    'TASK_COMMENT_MENTION'
                    );
                _mention_index := _mention_index + 1;
            END LOOP;

        RETURN JSON_BUILD_OBJECT(
            'id', _comment_id,
            'content', (_body ->> 'content')::TEXT,
            'task_name', _task_name,
            'project_id', (SELECT project_id FROM tasks WHERE id = _task_id),
            'project_name', (SELECT name FROM projects WHERE id = (SELECT project_id FROM tasks WHERE id = _task_id)),
            'team_name', (SELECT name FROM teams WHERE id = (_body ->> 'team_id')::UUID)
            );
    END
    $$;
  `);

  pgm.sql(`
    CREATE OR REPLACE FUNCTION create_project_comment(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _project_id    UUID;
        _created_by    UUID;
        _comment_id    UUID;
        _team_id       UUID;
        _reply_to_id   UUID;
        _user_name     TEXT;
        _project_name  TEXT;
        _content       TEXT;
        _mention_index INT := 0;
        _mention       JSON;
    BEGIN
        _project_id = (_body ->> 'project_id');
        _created_by = (_body ->> 'created_by');
        _content = (_body ->> 'content');
        _team_id = (_body ->> 'team_id');
        _reply_to_id = NULLIF((_body ->> 'reply_to_id'), '')::UUID;

        SELECT name FROM users WHERE id = _created_by LIMIT 1 INTO _user_name;
        SELECT name FROM projects WHERE id = _project_id INTO _project_name;

        INSERT INTO project_comments (content, created_by, project_id, reply_to_id)
        VALUES (_content, _created_by, _project_id, _reply_to_id)
        RETURNING id INTO _comment_id;

        FOR _mention IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'mentions')::JSON)
            LOOP
                INSERT INTO project_comment_mentions (comment_id, mentioned_index, mentioned_by, informed_by)
                VALUES (_comment_id, _mention_index, _created_by, (_mention ->> 'id')::UUID);

                PERFORM create_notification(
                        (SELECT id FROM users WHERE id = (_mention ->> 'id')::UUID),
                        (_team_id)::UUID,
                        null,
                        (_project_id)::UUID,
                        CONCAT('<b>', escape_html(_user_name), '</b> has mentioned you in a comment on <b>', escape_html(_project_name), '</b>'),
                        'notifications.mentionedInProjectComment',
                        JSONB_BUILD_OBJECT('user', _user_name, 'project', _project_name),
                        'PROJECT_COMMENT_MENTION'
                    );
                _mention_index := _mention_index + 1;

            END LOOP;

        RETURN JSON_BUILD_OBJECT(
                'id', (_comment_id)::UUID,
                'content', (_content)::TEXT,
                'user_id', (_created_by)::UUID,
                'created_by', (_user_name)::TEXT,
                'avatar_url', (SELECT avatar_url FROM users WHERE id = _created_by),
                'created_at', (SELECT created_at FROM project_comments WHERE id = _comment_id),
                'updated_at', (SELECT updated_at FROM project_comments WHERE id = _comment_id),
                'reply_to_id', (_reply_to_id)::UUID,
                'mentions', (SELECT COALESCE(JSON_AGG(rec), '[]'::JSON)
                            FROM (SELECT u.name  AS user_name,
                                         u.email AS user_email
                                  FROM project_comment_mentions pcm
                                        LEFT JOIN users u ON pcm.informed_by = u.id
                                  WHERE pcm.comment_id = _comment_id) rec),
                'project_name', (_project_name)::TEXT,
                'team_name', (SELECT name FROM teams WHERE id = (_team_id)::UUID)
            );
    END
    $$;
  `);

  pgm.sql(`
    CREATE OR REPLACE FUNCTION notify_task_assignment_update(
      _type text,
      _reporter_id uuid,
      _task_id uuid,
      _user_id uuid,
      _team_id uuid
    ) RETURNS json
    LANGUAGE plpgsql
    AS $$
    DECLARE
        _reporter_name         TEXT;
        _task_name             TEXT;
        _message               TEXT;
        _project_id            UUID;
        _message_key           TEXT;
        _message_params        JSONB;
        _notification_type_key TEXT;
    BEGIN
        IF (_reporter_id IS NOT NULL AND _task_id IS NOT NULL AND _user_id IS NOT NULL) THEN
            SELECT project_id FROM tasks WHERE id = _task_id INTO _project_id;
            SELECT team_id FROM projects WHERE id = _project_id INTO _team_id;

            INSERT INTO task_updates (type, reporter_id, task_id, user_id, team_id, project_id)
            VALUES (_type, _reporter_id, _task_id, _user_id, _team_id, (SELECT project_id FROM tasks WHERE id = _task_id));

            SELECT name FROM users WHERE id = _reporter_id INTO _reporter_name;
            SELECT name FROM tasks WHERE id = _task_id INTO _task_name;

            IF (_type = 'ASSIGN') THEN
                _message = CONCAT('<b>', _reporter_name, '</b> has assigned you to <b>', _task_name, '</b>');
                _message_key = 'notifications.taskAssigned';
                _notification_type_key = 'TASK_ASSIGNMENT';
            ELSE
                _message = CONCAT('<b>', _reporter_name, '</b> has removed you from <b>', _task_name, '</b>');
                _message_key = 'notifications.taskRemoved';
                _notification_type_key = 'TASK_UNASSIGN';
            END IF;

            _message_params = JSONB_BUILD_OBJECT('reporter', _reporter_name, 'task', _task_name);

            PERFORM create_notification(
                _user_id, _team_id, _task_id, _project_id, _message,
                _message_key, _message_params, _notification_type_key
            );

            RETURN JSON_BUILD_OBJECT(
                'receiver_socket_id', (SELECT socket_id FROM users WHERE id = _user_id),
                'team', (SELECT name FROM teams WHERE id = _team_id),
                'team_id', _team_id,
                'project', (SELECT name FROM projects WHERE id = _project_id),
                'project_color', (SELECT color_code FROM projects WHERE id = _project_id),
                'project_id', _project_id,
                'task_id', _task_id,
                'message', _message,
                'message_key', _message_key,
                'message_params', _message_params,
                'notification_type_key', _notification_type_key
            );
        END IF;

        RETURN NULL;
    END
    $$;
  `);
};
