'use strict';

exports.up = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION create_team_member(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _team_id        UUID;
        _user_id        UUID;
        _job_title_id   UUID;
        _team_member_id UUID;
        _role_id        UUID;
        _email          TEXT;
        _output         JSON;
    BEGIN
        _team_id = (_body ->> 'team_id')::UUID;

        -- Check if role_name is provided, otherwise fall back to is_admin flag
        IF is_null_or_empty((_body ->> 'role_name')) IS FALSE
        THEN
            SELECT id FROM roles WHERE name = (_body ->> 'role_name')::TEXT AND team_id = _team_id INTO _role_id;
        ELSIF ((_body ->> 'is_admin')::BOOLEAN IS TRUE)
        THEN
            SELECT id FROM roles WHERE team_id = _team_id AND admin_role IS TRUE AND name = 'Admin' INTO _role_id;
        ELSE
            SELECT id FROM roles WHERE team_id = _team_id AND default_role IS TRUE INTO _role_id;
        END IF;

        IF is_null_or_empty((_body ->> 'job_title')) IS FALSE
        THEN
            SELECT insert_job_title((_body ->> 'job_title')::TEXT, _team_id) INTO _job_title_id;
        ELSE
            _job_title_id = NULL;
        END IF;

        CREATE TEMPORARY TABLE temp_new_team_members (
            name                TEXT,
            email               TEXT,
            is_new              BOOLEAN,
            team_member_id      UUID,
            team_member_user_id UUID
        );

        FOR _email IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'emails')::JSON)
            LOOP

                _email = LOWER(BTRIM(TRIM('"' FROM _email)::TEXT));

                -- Skip addresses that already belong to (or are invited to) this team
                CONTINUE WHEN EXISTS(SELECT 1
                                     FROM team_member_info_view
                                     WHERE team_id = _team_id
                                       AND LOWER(TRIM(email)) = _email);

                SELECT id FROM users WHERE email = _email INTO _user_id;

                INSERT INTO team_members (job_title_id, user_id, team_id, role_id)
                VALUES (_job_title_id, _user_id, _team_id, _role_id)
                RETURNING id INTO _team_member_id;

                IF EXISTS(SELECT id
                          FROM email_invitations
                          WHERE email = _email
                            AND team_id = _team_id)
                THEN
                    DELETE FROM email_invitations WHERE email = _email AND team_id = _team_id;
                END IF;

                INSERT INTO email_invitations(team_id, team_member_id, email, name)
                VALUES (_team_id, _team_member_id, _email, SPLIT_PART(_email, '@', 1));

                INSERT INTO temp_new_team_members (is_new, team_member_id, team_member_user_id, name, email)
                VALUES ((is_null_or_empty(_user_id)), _team_member_id, _user_id,
                        (SELECT name FROM users WHERE id = _user_id), _email);
            END LOOP;

        SELECT ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec)))
        FROM (SELECT * FROM temp_new_team_members) rec
        INTO _output;

        DROP TABLE IF EXISTS temp_new_team_members;

        RETURN _output;
    END;
    $$;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    CREATE OR REPLACE FUNCTION create_team_member(_body json) RETURNS json
        LANGUAGE plpgsql
    AS
    $$
    DECLARE
        _team_id        UUID;
        _user_id        UUID;
        _job_title_id   UUID;
        _team_member_id UUID;
        _role_id        UUID;
        _email          TEXT;
        _output         JSON;
    BEGIN
        _team_id = (_body ->> 'team_id')::UUID;

        -- Check if role_name is provided, otherwise fall back to is_admin flag
        IF is_null_or_empty((_body ->> 'role_name')) IS FALSE
        THEN
            SELECT id FROM roles WHERE name = (_body ->> 'role_name')::TEXT AND team_id = _team_id INTO _role_id;
        ELSIF ((_body ->> 'is_admin')::BOOLEAN IS TRUE)
        THEN
            SELECT id FROM roles WHERE team_id = _team_id AND admin_role IS TRUE AND name = 'Admin' INTO _role_id;
        ELSE
            SELECT id FROM roles WHERE team_id = _team_id AND default_role IS TRUE INTO _role_id;
        END IF;

        IF is_null_or_empty((_body ->> 'job_title')) IS FALSE
        THEN
            SELECT insert_job_title((_body ->> 'job_title')::TEXT, _team_id) INTO _job_title_id;
        ELSE
            _job_title_id = NULL;
        END IF;

        CREATE TEMPORARY TABLE temp_new_team_members (
            name                TEXT,
            email               TEXT,
            is_new              BOOLEAN,
            team_member_id      UUID,
            team_member_user_id UUID
        );

        FOR _email IN SELECT * FROM JSON_ARRAY_ELEMENTS((_body ->> 'emails')::JSON)
            LOOP

                _email = LOWER(BTRIM(TRIM('"' FROM _email)::TEXT));

                SELECT id FROM users WHERE email = _email INTO _user_id;

                INSERT INTO team_members (job_title_id, user_id, team_id, role_id)
                VALUES (_job_title_id, _user_id, _team_id, _role_id)
                RETURNING id INTO _team_member_id;

                IF EXISTS(SELECT id
                          FROM email_invitations
                          WHERE email = _email
                            AND team_id = _team_id)
                THEN
                    DELETE FROM email_invitations WHERE email = _email AND team_id = _team_id;
                END IF;

                INSERT INTO email_invitations(team_id, team_member_id, email, name)
                VALUES (_team_id, _team_member_id, _email, SPLIT_PART(_email, '@', 1));

                INSERT INTO temp_new_team_members (is_new, team_member_id, team_member_user_id, name, email)
                VALUES ((is_null_or_empty(_user_id)), _team_member_id, _user_id,
                        (SELECT name FROM users WHERE id = _user_id), _email);
            END LOOP;

        SELECT ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec)))
        FROM (SELECT * FROM temp_new_team_members) rec
        INTO _output;

        DROP TABLE temp_new_team_members;

        RETURN _output;
    END;
    $$;
  `);
};
