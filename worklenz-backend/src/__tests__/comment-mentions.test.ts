import { resolveLatestCommentMentions } from "../shared/comment-mentions";

describe("resolveLatestCommentMentions", () => {
  it("names the mentions of each row and drops the helper column", () => {
    const rows = [
      { latest_comment: "{1} and {0}, then {1}", latest_comment_mentions: ["Ann", "Bob"] },
      { latest_comment: "keeps {0}", latest_comment_mentions: [] },
      { latest_comment: null, latest_comment_mentions: null },
    ];

    resolveLatestCommentMentions(rows);

    const mention = (name: string) => `<span class="mentions"> @${name} </span>`;
    expect(rows).toEqual([
      { latest_comment: `${mention("Bob")} and ${mention("Ann")}, then ${mention("Bob")}` },
      { latest_comment: "keeps {0}" },
      { latest_comment: null },
    ]);
  });
});
