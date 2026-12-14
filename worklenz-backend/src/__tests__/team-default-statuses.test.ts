import fs from 'fs';
import path from 'path';

const mockClient = {
  query: jest.fn(),
  release: jest.fn(),
};

jest.mock('../config/db', () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(async () => mockClient),
  },
}));

import TeamDefaultStatusesController, {
  SYSTEM_DEFAULT_STATUSES,
  normalizeStatusColorCode,
  validateStatusName,
} from '../controllers/team-default-statuses-controller';
import teamOwnerOrAdminValidator from '../middlewares/validators/team-owner-or-admin-validator';
import teamDefaultStatusesApiRouter from '../routes/apis/team-default-statuses-api-router';

const db = require('../config/db').default;

const TEAM_ID = '11111111-1111-1111-1111-111111111111';
const STATUS_ID = '22222222-2222-2222-2222-222222222222';
const STATUS_ID_2 = '33333333-3333-3333-3333-333333333333';
const CAT_TODO = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const CAT_DOING = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

const createRes = () => ({
  status: jest.fn().mockReturnThis(),
  send: jest.fn().mockReturnThis(),
});

describe('TeamDefaultStatusesController & helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    db.query.mockResolvedValue({ rows: [], rowCount: 0 });
    mockClient.query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  describe('validateStatusName', () => {
    it('rejects empty or whitespace-only names', () => {
      expect(validateStatusName('')).toMatchObject({ valid: false });
      expect(validateStatusName('   ')).toMatchObject({ valid: false });
      expect(validateStatusName(null)).toMatchObject({ valid: false });
    });

    it('rejects names exceeding 50 characters', () => {
      const longName = 'a'.repeat(51);
      expect(validateStatusName(longName)).toMatchObject({ valid: false });
    });

    it('trims valid names up to 50 characters', () => {
      const exact50 = 'a'.repeat(50);
      expect(validateStatusName(`  ${exact50}  `)).toEqual({ valid: true, value: exact50 });
    });
  });

  describe('normalizeStatusColorCode', () => {
    it('returns null for empty inputs', () => {
      expect(normalizeStatusColorCode(null)).toEqual({ valid: true, value: null });
      expect(normalizeStatusColorCode('')).toEqual({ valid: true, value: null });
    });

    it('normalizes 3-digit and strict 8-digit hex codes to #rrggbb lowercase', () => {
      expect(normalizeStatusColorCode('#ABC')).toEqual({ valid: true, value: '#aabbcc' });
      expect(normalizeStatusColorCode('#3B82F680')).toEqual({ valid: true, value: '#3b82f6' });
    });

    it('rejects invalid color strings including non-8-char alpha and malformed hex', () => {
      expect(normalizeStatusColorCode('red')).toEqual({ valid: false, value: null });
      expect(normalizeStatusColorCode('#12345')).toEqual({ valid: false, value: null });
      expect(normalizeStatusColorCode('#1234567')).toEqual({ valid: false, value: null });
      expect(normalizeStatusColorCode('#123456789')).toEqual({ valid: false, value: null });
      expect(normalizeStatusColorCode('#123456zz')).toEqual({ valid: false, value: null });
      expect(normalizeStatusColorCode('#gggggggg')).toEqual({ valid: false, value: null });
    });
  });

  describe('SYSTEM_DEFAULT_STATUSES & lazy seeding', () => {
    it('defines 9 unique deterministic UUIDs with expected names, colors, is_closed, and sort_order 0..8', () => {
      expect(SYSTEM_DEFAULT_STATUSES).toHaveLength(9);
      const ids = new Set(SYSTEM_DEFAULT_STATUSES.map(s => s.id));
      expect(ids.size).toBe(9);
      expect(SYSTEM_DEFAULT_STATUSES.map(s => ({
        name: s.name,
        categoryFlag: s.categoryFlag,
        color_code: s.color_code,
        sort_order: s.sort_order,
        is_closed: s.is_closed,
      }))).toEqual([
        { name: 'Backlog', categoryFlag: 'todo', color_code: '#64748b', sort_order: 0, is_closed: false },
        { name: 'To Do', categoryFlag: 'todo', color_code: '#3b82f6', sort_order: 1, is_closed: false },
        { name: 'In Progress', categoryFlag: 'doing', color_code: '#0ea5e9', sort_order: 2, is_closed: false },
        { name: 'In Review', categoryFlag: 'doing', color_code: '#8b5cf6', sort_order: 3, is_closed: false },
        { name: 'QA', categoryFlag: 'doing', color_code: '#f59e0b', sort_order: 4, is_closed: false },
        { name: 'Blocked', categoryFlag: 'doing', color_code: '#ef4444', sort_order: 5, is_closed: false },
        { name: 'Done', categoryFlag: 'done', color_code: '#10b981', sort_order: 6, is_closed: false },
        { name: 'Closed', categoryFlag: 'done', color_code: '#059669', sort_order: 7, is_closed: true },
        { name: 'Cancelled', categoryFlag: 'cancelled', color_code: '#6b7280', sort_order: 8, is_closed: false },
      ]);
    });

    it('maps synthetic default status UUID to newly seeded DB row ID on first mutation', async () => {
      const syntheticId = SYSTEM_DEFAULT_STATUSES[3].id; // In Review
      const realDbId = '99999999-9999-4999-8999-999999999999';
      const updated = {
        id: realDbId,
        name: 'Code Review',
        category_id: CAT_DOING,
        color_code: '#8b5cf6',
        color_code_dark: '#8b5cf6',
      };

      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 0 }] }) // ensure count = 0
        .mockResolvedValueOnce({
          rows: [
            { id: '11111111-1111-4111-8111-111111111111', name: 'Backlog' },
            { id: '22222222-2222-4222-8222-222222222222', name: 'To Do' },
            { id: '33333333-3333-4333-8333-333333333333', name: 'In Progress' },
            { id: realDbId, name: 'In Review' },
            { id: '55555555-5555-4555-8555-555555555555', name: 'QA' },
            { id: '66666666-6666-4666-8666-666666666666', name: 'Blocked' },
            { id: '77777777-7777-4777-8777-777777777777', name: 'Done' },
          ],
        }) // lazy seed insert
        .mockResolvedValueOnce({ rows: [] }) // no duplicate
        .mockResolvedValueOnce({ rows: [updated] }) // CTE update
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateName(
        {
          user: { team_id: TEAM_ID },
          params: { id: syntheticId },
          body: { name: 'Code Review' },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('WITH updated AS'),
        [realDbId, TEAM_ID, 'Code Review']
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true, body: updated }));
    });
  });

  describe('get (strictly read-only)', () => {
    it('returns computed system defaults without writing to DB when workspace has no custom rows', async () => {
      const fallbackRows = [
        { id: CAT_TODO, name: 'To Do', category_id: CAT_TODO, color_code: '#a9a9a9', is_default: true },
      ];
      db.query
        .mockResolvedValueOnce({ rows: [] }) // fetchTeamDefaultStatuses
        .mockResolvedValueOnce({ rows: fallbackRows }); // fetchSystemDefaultStatuses

      const res = createRes();
      await TeamDefaultStatusesController.get({ user: { team_id: TEAM_ID } } as any, res as any);

      expect(db.connect).not.toHaveBeenCalled();
      expect(mockClient.query).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: fallbackRows })
      );
    });

    it('returns existing workspace default statuses when present', async () => {
      const existingRows = [
        { id: STATUS_ID, name: 'Backlog', category_id: CAT_TODO, color_code: '#a9a9a9', is_default: false },
      ];
      db.query.mockResolvedValueOnce({ rows: existingRows });

      const res = createRes();
      await TeamDefaultStatusesController.get({ user: { team_id: TEAM_ID } } as any, res as any);

      expect(db.connect).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: existingRows })
      );
    });
  });

  describe('create', () => {
    it('prevents duplicate status names in the same workspace', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: CAT_TODO }] }); // category exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ id: STATUS_ID }] }) // duplicate check
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.create(
        {
          user: { team_id: TEAM_ID },
          body: { name: 'To Do', category_id: CAT_TODO },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        [TEAM_ID]
      );
      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: false, message: 'A status with this name already exists.' })
      );
    });

    it('creates a new workspace default status with normalized color', async () => {
      const created = {
        id: STATUS_ID,
        name: 'In Review',
        category_id: CAT_DOING,
        color_code: '#3b82f6',
      };
      db.query.mockResolvedValueOnce({ rows: [{ id: CAT_DOING }] }); // category exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [] }) // no duplicate
        .mockResolvedValueOnce({ rows: [created] }) // insert
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.create(
        {
          user: { team_id: TEAM_ID },
          body: { name: '  In Review  ', category_id: CAT_DOING, color_code: '#3B82F6' },
        } as any,
        res as any
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: created })
      );
    });
  });

  describe('updateName', () => {
    it('updates status name inside team lock using CTE RETURNING', async () => {
      const updated = { id: STATUS_ID, name: 'Ready', category_id: CAT_TODO, color_code: '#a9a9a9', color_code_dark: '#888888' };
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [] }) // no duplicate
        .mockResolvedValueOnce({ rows: [updated] }) // CTE update
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateName(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { name: '  Ready  ' },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        [TEAM_ID]
      );
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('WITH updated AS'),
        [STATUS_ID, TEAM_ID, 'Ready']
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true, body: updated }));
    });

    it('rejects duplicate names on rename', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ id: STATUS_ID_2 }] }) // duplicate found
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateName(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { name: 'Doing' },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: false, message: 'A status with this name already exists.' })
      );
    });

    it('returns 404 when status does not exist', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [] }) // no duplicate
        .mockResolvedValueOnce({ rows: [] }) // update returns 0 rows
        .mockResolvedValueOnce({ rows: [] }); // ROLLBACK

      const res = createRes();
      await TeamDefaultStatusesController.updateName(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { name: 'Ready' },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('updateColor', () => {
    it('rejects invalid hex color codes with 400', async () => {
      const res = createRes();
      await TeamDefaultStatusesController.updateColor(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { color_code: '#123456zz' },
        } as any,
        res as any
      );

      expect(res.status).toHaveBeenCalledWith(400);
    });

    it('updates color inside team lock using CTE RETURNING', async () => {
      const updated = { id: STATUS_ID, name: 'To Do', category_id: CAT_TODO, color_code: '#ef4444', color_code_dark: '#ef4444' };
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [updated] }) // CTE update
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateColor(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { color_code: '#EF444480' },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('WITH updated AS'),
        [STATUS_ID, TEAM_ID, '#ef4444']
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true, body: updated }));
    });
  });

  describe('updateCategory & deleteById guards', () => {
    it('blocks moving the last status out of a category', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: CAT_DOING }] }); // target category exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ category_id: CAT_TODO }] }) // current status
        .mockResolvedValueOnce({ rows: [{ count: 1 }] }) // only 1 in source category
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateCategory(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { category_id: CAT_DOING },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        [TEAM_ID]
      );
      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          done: false,
          message: 'At least one status should exist under each category.',
        })
      );
    });

    it('updates category using CTE RETURNING when source category has >= 2 statuses', async () => {
      const updated = { id: STATUS_ID, name: 'Ready', category_id: CAT_DOING, color_code: '#3b82f6', color_code_dark: '#60a5fa' };
      db.query.mockResolvedValueOnce({ rows: [{ id: CAT_DOING }] }); // target category exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 4 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ category_id: CAT_TODO }] }) // current status
        .mockResolvedValueOnce({ rows: [{ count: 2 }] }) // 2 in source category
        .mockResolvedValueOnce({ rows: [updated] }) // CTE update
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateCategory(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
          body: { category_id: CAT_DOING },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('WITH updated AS'),
        [STATUS_ID, TEAM_ID, CAT_DOING, null]
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true, body: updated }));
    });

    it('blocks deleting the last status in a category', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ category_id: CAT_TODO }] })
        .mockResolvedValueOnce({ rows: [{ count: 1 }] })
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.deleteById(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        [TEAM_ID]
      );
      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          done: false,
          message: 'At least one status should exist under each category.',
        })
      );
    });

    it('deletes a status when another status remains in the same category', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 4 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ category_id: CAT_TODO }] })
        .mockResolvedValueOnce({ rows: [{ count: 2 }] })
        .mockResolvedValueOnce({ rows: [] }) // DELETE
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.deleteById(
        {
          user: { team_id: TEAM_ID },
          params: { id: STATUS_ID },
        } as any,
        res as any
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: { id: STATUS_ID } })
      );
    });
  });

  describe('updateOrder', () => {
    it('rejects duplicate status IDs', async () => {
      const res = createRes();
      await TeamDefaultStatusesController.updateOrder(
        {
          user: { team_id: TEAM_ID },
          body: { status_order: [STATUS_ID, STATUS_ID] },
        } as any,
        res as any
      );

      expect(res.status).toHaveBeenCalledWith(400);
    });

    it('updates sort_order atomically inside team lock for valid status order', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 3 }] }) // ensure count
        .mockResolvedValueOnce({ rows: [{ updated_count: 2 }] }) // updateOrder query
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const res = createRes();
      await TeamDefaultStatusesController.updateOrder(
        {
          user: { team_id: TEAM_ID },
          body: { status_order: [STATUS_ID, STATUS_ID_2] },
        } as any,
        res as any
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('pg_advisory_xact_lock'),
        [TEAM_ID]
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: { updated_count: 2 } })
      );
    });
  });

  describe('reset', () => {
    it('deletes custom workspace statuses and returns computed system defaults without re-inserting', async () => {
      mockClient.query.mockResolvedValue({ rows: [] });
      const defaults = [
        { id: CAT_TODO, name: 'To Do', is_default: true },
        { id: CAT_DOING, name: 'Doing', is_default: true },
      ];
      db.query.mockResolvedValueOnce({ rows: defaults });

      const res = createRes();
      await TeamDefaultStatusesController.reset({ user: { team_id: TEAM_ID } } as any, res as any);

      expect(mockClient.query).toHaveBeenCalledWith(
        'DELETE FROM team_default_task_statuses WHERE team_id = $1::uuid',
        [TEAM_ID]
      );
      expect(mockClient.query).not.toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO team_default_task_statuses'),
        expect.anything()
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: defaults })
      );
    });
  });

  describe('router & migration safeguards', () => {
    it('protects every route including GET / with teamOwnerOrAdminValidator', () => {
      const routeLayers = (teamDefaultStatusesApiRouter as any).stack.filter((layer: any) => layer.route);
      expect(routeLayers.length).toBe(8);

      for (const layer of routeLayers) {
        const handles = layer.route.stack.map((s: any) => s.handle);
        expect(handles).toContain(teamOwnerOrAdminValidator);
      }
    });

    it('migration updates create_project to copy team_default_task_statuses with fallback', () => {
      const migrationPath = path.resolve(
        __dirname,
        '../../database/pg-migrations/1796500000000_team_default_task_statuses.js'
      );
      const sql = fs.readFileSync(migrationPath, 'utf8');
      expect(sql).toContain('CREATE TABLE IF NOT EXISTS team_default_task_statuses');
      expect(sql).toContain('IF EXISTS (SELECT 1 FROM team_default_task_statuses WHERE team_id = _team_id)');
      expect(sql).toContain('INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)');
      expect(sql).toContain("VALUES ('To Do'");
      expect(sql).toContain("VALUES ('Doing'");
      expect(sql).toContain("VALUES ('Done'");
    });

    it('latest 7-status migration updates complete_account_setup and create_project with deleted_at guard', () => {
      const migrationPath = path.resolve(
        __dirname,
        '../../database/pg-migrations/1797000000000_worklenz_custom_default_7_statuses.js'
      );
      const sql = fs.readFileSync(migrationPath, 'utf8');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION complete_account_setup');
      expect(sql).toContain('CREATE OR REPLACE FUNCTION create_project');
      expect(sql).toContain('AND deleted_at IS NULL');
      expect(sql).toContain("'Backlog'");
      expect(sql).toContain("'#64748b'");
      expect(sql).toContain("'To Do'");
      expect(sql).toContain("'#3b82f6'");
      expect(sql).toContain("'In Progress'");
      expect(sql).toContain("'#0ea5e9'");
      expect(sql).toContain("'In Review'");
      expect(sql).toContain("'#8b5cf6'");
      expect(sql).toContain("'QA'");
      expect(sql).toContain("'#f59e0b'");
      expect(sql).toContain("'Blocked'");
      expect(sql).toContain("'#ef4444'");
      expect(sql).toContain("'Done'");
      expect(sql).toContain("'#10b981'");
    });
  });
});
