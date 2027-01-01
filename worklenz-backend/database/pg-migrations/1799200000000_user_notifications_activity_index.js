'use strict';

// The Home Inbox Activity feed reads one user's task notifications, newest first.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE INDEX IF NOT EXISTS idx_user_notifications_task_activity
      ON user_notifications (user_id, created_at DESC, id DESC)
      WHERE task_id IS NOT NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP INDEX IF EXISTS idx_user_notifications_task_activity;`);
};
