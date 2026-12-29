import { randomUUID } from "crypto";
import { Client } from "pg";
import { normalizeReaction } from "../shared/task-comment-reactions";

describe("task comment reaction values", () => {
  it.each([
    ["like", "like"],
    ["👍", "like"],
    ["❤️", "love"],
    ["🚀", "🚀"],
    ["👨‍👩‍👧‍👦", "👨‍👩‍👧‍👦"],
    ["#️⃣", "#️⃣"],
    ["🇵🇱", "🇵🇱"]
  ])("stores %s as %s", (value, stored) => {
    expect(normalizeReaction(value)).toBe(stored);
  });

  it.each([[""], ["dislike"], ["a"], ["1"], ["🚀🚀"], ["<b>"], [undefined], [["like"]]])("rejects %j", value => {
    expect(normalizeReaction(value)).toBeNull();
  });
});

// This optional integration test creates a temporary schema in a disposable database.
const describeDatabase = process.env.REACTIONS_TEST_DATABASE_URL ? describe : describe.skip;
describeDatabase("task comment reaction migration (PostgreSQL)", () => {
  const client = new Client({ connectionString: process.env.REACTIONS_TEST_DATABASE_URL });

  beforeAll(async () => {
    await client.connect();
    await client.query("BEGIN");
    const schema = `task_reaction_test_${randomUUID().replace(/-/g, "")}`;
    await client.query(`CREATE SCHEMA ${schema}; SET LOCAL search_path TO ${schema};`);
  });
  afterAll(async () => {
    await client.query("ROLLBACK");
    await client.end();
  });

  it("keeps existing reactions and accepts any emoji afterwards", async () => {
    await client.query(`
      CREATE TYPE REACTION_TYPES AS ENUM ('like', 'curious');
      CREATE TABLE task_comment_reactions(
        comment_id int,
        reaction_type REACTION_TYPES DEFAULT 'like'::REACTION_TYPES NOT NULL
      );
      INSERT INTO task_comment_reactions VALUES (1, 'like'), (2, 'curious');
    `);
    const statements: string[] = [];
    await require("../../database/pg-migrations/1798500000000_allow_any_emoji_task_comment_reactions.js")
      .up({ sql: (value: string) => statements.push(value) });
    for (const sql of statements) await client.query(sql);

    await client.query("INSERT INTO task_comment_reactions VALUES (3, '🚀'), (4, DEFAULT)");
    const { rows } = await client.query("SELECT reaction_type FROM task_comment_reactions ORDER BY comment_id");

    expect(rows.map(row => row.reaction_type)).toEqual(["like", "curious", "🚀", "like"]);
  });
});
