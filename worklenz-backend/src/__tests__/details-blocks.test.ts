/**
 * Collapsible <details>/<summary> blocks (D113): sanitizers, REST body validators
 * (html and markdown formats) and the comment read API.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), connect: jest.fn(), pool: { connect: jest.fn() } },
}));

import db from "../config/db";
import TaskCommentsController from "../controllers/task-comments-controller";
import taskCommentBodyValidator from "../middlewares/validators/task-comment-body-validator";
import taskCreateBodyValidator from "../middlewares/validators/task-create-body--validator";
import tasksBodyValidator from "../middlewares/validators/tasks-body-validator";
import { sanitizeCommentContent, sanitizeRichTextDescription } from "../shared/utils";

const mockedQuery = (db as unknown as { query: jest.Mock }).query;

const SANITIZERS: [string, (value: string) => string][] = [
  ["sanitizeRichTextDescription", sanitizeRichTextDescription],
  ["sanitizeCommentContent", sanitizeCommentContent],
];

describe.each(SANITIZERS)("%s: collapsible blocks", (_name, clean) => {
  it.each([
    ["<details open>", "<details open>"],
    ['<details open="open">', '<details open="open">'],
    ['<details open="true">', '<details open="true">'],
    ["<details>", "<details>"],
  ])("keeps %s", (input, expected) => {
    expect(clean(`${input}<summary>Log</summary><p>body</p></details>`)).toBe(
      `${expected}<summary>Log</summary><p>body</p></details>`
    );
  });

  it("strips XSS inside details and summary", () => {
    const output = clean(
      '<details open ontoggle="alert(1)" style="x:expression(alert(1))">' +
        '<summary onclick="alert(2)">Log<script>alert(3)</script><img src="x" onerror="alert(4)"></summary>' +
        '<p onmouseover="alert(5)"><a href="javascript:alert(6)">link</a></p>' +
        "<img src=x onerror=alert(7)><iframe src='https://evil.example'></iframe></details>"
    );

    expect(output).not.toMatch(/ontoggle|onclick|onerror|onmouseover|javascript:|<script|<img|<iframe|style=|alert/);
    expect(output).toContain("<details open>");
    expect(output).toContain("<summary>Log</summary>");
  });

  it("allows open on details only", () => {
    expect(clean('<div open="open"><summary open>s</summary><p open>p</p></div>')).toBe(
      "<div><summary>s</summary><p>p</p></div>"
    );
  });
});

const MARKDOWN = [
  "<details open>",
  '<summary>See <a href="https://example.com/log">log</a></summary>',
  "",
  "**bold**",
  "",
  "- one",
  "- two",
  "",
  "```js",
  "const a = 1;",
  "",
  "const b = 2;",
  "```",
  "",
  "</details>",
].join("\n");

const HTML =
  '<details open><summary>See <a href="https://example.com/log">log</a></summary>' +
  "<p><strong>bold</strong></p><ul><li>one</li><li>two</li></ul>" +
  '<pre><code class="language-js">const a = 1;\n\nconst b = 2;\n</code></pre></details>';

const expectIntactBlock = (content: string) => {
  expect(content).toContain("<details open>");
  expect(content).toContain("<summary>");
  expect(content).toContain("<strong>bold</strong>");
  expect(content).toContain("<li>one</li>");
  expect(content).toContain('<code class="language-js">const a = 1;\n\nconst b = 2;\n</code>');
  expect(content).toContain("</details>");
};

const taskBody = { name: "Task", priority_id: "pr-1", status_id: "st-1", project_id: "p-1" };

// Create and update bodies of descriptions and comments pass through these validators for
// session and service-token requests alike.
describe.each([
  ["task create", taskCreateBodyValidator, taskBody, "description"],
  ["task update", tasksBodyValidator, taskBody, "description"],
  ["comment create/update", taskCommentBodyValidator, { task_id: "t-1" }, "content"],
] as const)("REST %s", (_name, validator, baseBody, field) => {
  it.each([
    ["markdown", MARKDOWN],
    ["html", HTML],
  ])("keeps the block in %s format", (format, value) => {
    const req = {
      body: { ...baseBody, format, [field]: value } as Record<string, string>,
      query: {},
      user: { id: "u-1", team_id: "t-1" },
    };
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis() };
    const next = jest.fn();

    validator(req as never, res as never, next);

    expect(res.send).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expectIntactBlock(req.body[field]);
  });
});

describe("comment read API", () => {
  const read = async (content: string) => {
    mockedQuery.mockResolvedValue({
      rows: [{ id: "c-1", content, mentions: [], attachments: [], is_deleted: false }],
    });
    const res = { status: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis() };
    await TaskCommentsController.getByTaskId({ params: { id: "t-1" } } as never, res as never);
    return res.send.mock.calls[0][0].body[0] as { content: string };
  };

  it("leaves the newlines of a comment with a collapsible block alone", async () => {
    const content = "<details>\n<summary>Log</summary>\n\n<pre><code>a\nb\n</code></pre>\n</details>";

    expect((await read(content)).content).toBe(content);
  });

  it("still turns newlines into breaks for other comments", async () => {
    expect((await read("first\nsecond")).content).toBe("first</br>second");
  });
});
