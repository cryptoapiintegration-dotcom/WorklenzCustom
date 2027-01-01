import db from "../config/db";
import { resolveLatestCommentMentions } from "../shared/comment-mentions";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));

const mockedDb = db as jest.Mocked<typeof db>;

describe("resolveLatestCommentMentions", () => {
  beforeEach(() => mockedDb.query.mockReset());

  it("names the mentions of each row, reading only comments with placeholders", async () => {
    mockedDb.query.mockResolvedValue({ rows: [{ comment_id: "c1", names: ["Ann", "Bob"] }] } as any);
    const rows = [
      { latest_comment_id: "c1", latest_comment: "{1} and {0}, then {1}" },
      { latest_comment_id: "c2", latest_comment: "keeps {0}" },
      { latest_comment_id: "c3", latest_comment: "no mentions" },
      { latest_comment_id: null, latest_comment: null },
    ];

    await resolveLatestCommentMentions(rows);

    const mention = (name: string) => `<span class="mentions"> @${name} </span>`;
    expect(rows.map(row => row.latest_comment)).toEqual([
      `${mention("Bob")} and ${mention("Ann")}, then ${mention("Bob")}`,
      "keeps {0}",
      "no mentions",
      null,
    ]);
    expect(mockedDb.query).toHaveBeenCalledTimes(1);
    expect(mockedDb.query.mock.calls[0][1]).toEqual([["c1", "c2"]]);
  });

  it("does not query when no comment has placeholders", async () => {
    await resolveLatestCommentMentions([{ latest_comment_id: "c3", latest_comment: "plain" }, {}]);

    expect(mockedDb.query).not.toHaveBeenCalled();
  });
});
