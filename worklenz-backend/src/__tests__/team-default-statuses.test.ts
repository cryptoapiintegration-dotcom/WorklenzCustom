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
  normalizeStatusColorCode,
  validateStatusName,
} from '../controllers/team-default-statuses-controller';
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

    it('normalizes 3-digit and 8-digit hex codes to #rrggbb lowercase', () => {
      expect(normalizeStatusColorCode('#ABC')).toEqual({ valid: true, value: '#aabbcc' });
      expect(normalizeStatusColorCode('#3B82F680')).toEqual({ valid: true, value: '#3b82f6' });
    });

    it('rejects invalid color strings', () => {
      expect(normalizeStatusColorCode('red')).toEqual({ valid: false, value: null });
      expect(normalizeStatusColorCode('#12345')).toEqual({ valid: false, value: null });
    });
  });

  describe('get', () => {
    it('seeds default statuses when workspace has none and returns ordered rows', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
        .mockResolvedValueOnce({ rows: [{ count: 0 }] }) // count
        .mockResolvedValueOnce({ rows: [] }) // insert defaults
        .mockResolvedValueOnce({ rows: [] }); // COMMIT

      const expectedRows = [
        { id: STATUS_ID, name: 'To Do', category_id: CAT_TODO, color_code: '#a9a9a9' },
      ];
      db.query.mockResolvedValueOnce({ rows: expectedRows });

      const res = createRes();
      await TeamDefaultStatusesController.get({ user: { team_id: TEAM_ID } } as any, res as any);

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO team_default_task_statuses'),
        [TEAM_ID]
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: expectedRows })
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

  describe('updateCategory & deleteById guards', () => {
    it('blocks moving the last status out of a category', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ id: CAT_DOING }] }); // target category exists
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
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
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({
          done: false,
          message: 'At least one status should exist under each category.',
        })
      );
    });

    it('blocks deleting the last status in a category', async () => {
      mockClient.query
        .mockResolvedValueOnce({ rows: [] }) // BEGIN
        .mockResolvedValueOnce({ rows: [] }) // advisory lock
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

    it('updates sort_order atomically for valid status order', async () => {
      db.query.mockResolvedValueOnce({ rows: [{ updated_count: 2 }] });
      const res = createRes();
      await TeamDefaultStatusesController.updateOrder(
        {
          user: { team_id: TEAM_ID },
          body: { status_order: [STATUS_ID, STATUS_ID_2] },
        } as any,
        res as any
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: { updated_count: 2 } })
      );
    });
  });

  describe('reset', () => {
    it('restores default To Do, Doing, Done statuses', async () => {
      mockClient.query.mockResolvedValue({ rows: [] });
      const defaults = [
        { id: STATUS_ID, name: 'To Do' },
        { id: STATUS_ID_2, name: 'Doing' },
      ];
      db.query.mockResolvedValueOnce({ rows: defaults });

      const res = createRes();
      await TeamDefaultStatusesController.reset({ user: { team_id: TEAM_ID } } as any, res as any);

      expect(mockClient.query).toHaveBeenCalledWith(
        'DELETE FROM team_default_task_statuses WHERE team_id = $1::uuid',
        [TEAM_ID]
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: true, body: defaults })
      );
    });
  });

  describe('router & migration safeguards', () => {
    it('registers all expected routes on teamDefaultStatusesApiRouter', () => {
      const routes = (teamDefaultStatusesApiRouter as any).stack
        .filter((layer: any) => layer.route)
        .map((layer: any) => ({
          path: layer.route.path,
          methods: Object.keys(layer.route.methods),
        }));

      expect(routes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: '/', methods: expect.arrayContaining(['get']) }),
          expect.objectContaining({ path: '/', methods: expect.arrayContaining(['post']) }),
          expect.objectContaining({ path: '/reset', methods: expect.arrayContaining(['post']) }),
          expect.objectContaining({ path: '/order', methods: expect.arrayContaining(['put']) }),
          expect.objectContaining({ path: '/name/:id', methods: expect.arrayContaining(['put']) }),
          expect.objectContaining({ path: '/color/:id', methods: expect.arrayContaining(['put']) }),
          expect.objectContaining({ path: '/category/:id', methods: expect.arrayContaining(['put']) }),
          expect.objectContaining({ path: '/:id', methods: expect.arrayContaining(['delete']) }),
        ])
      );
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
  });
});
