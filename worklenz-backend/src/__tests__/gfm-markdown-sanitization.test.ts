import { sanitizeCommentContent, sanitizeRichTextDescription } from "../shared/utils";
import { markdownToSafeHtml } from "../shared/markdown";
import { addComment } from "../mcp/tools/add-comment";
import taskCreateBodyValidator from "../middlewares/validators/task-create-body--validator";
import tasksBodyValidator from "../middlewares/validators/tasks-body-validator";
import taskCommentBodyValidator from "../middlewares/validators/task-comment-body-validator";

describe("GFM sanitizers (sanitizeRichTextDescription & sanitizeCommentContent)", () => {
  const gfmHtml =
    "<h1>H1</h1><h2>H2</h2><h3>H3</h3><h4>H4</h4><h5>H5</h5><h6>H6</h6>" +
    "<p>Text <strong>bold</strong> <em>italic</em> <s>strike</s> <u>under</u> <code>inline</code></p>" +
    "<hr>" +
    '<blockquote class="rich-blockquote"><p>Quote</p></blockquote>' +
    '<pre class="rich-code-block"><code class="language-ts">const x = 1;</code></pre>' +
    '<ul class="rich-task-list" data-type="taskList">' +
    '<li class="rich-task-item is-checked" data-type="taskItem" data-checked="true">' +
    '<label contenteditable="false"><input type="checkbox" checked disabled aria-label="done"></label>' +
    '<div class="rich-task-item-content">Done</div></li></ul>' +
    '<ol start="2"><li data-list="ordered">Second</li></ol>' +
    '<table><thead><tr><th align="left" colspan="2">Header</th></tr></thead>' +
    '<tbody><tr><td rowspan="1" align="center">A</td><td>B</td></tr></tbody></table>' +
    '<a href="https://example.com" class="comment-link">Link</a>' +
    '<a href="/tasks/1">Rel</a>' +
    '<a href="mailto:user@example.com">Mail</a>' +
    '<span class="mention" data-type="mention" data-id="u1" data-label="Alice" data-color="#1890ff">@Alice</span>';

  it.each([
    ["sanitizeRichTextDescription", sanitizeRichTextDescription],
    ["sanitizeCommentContent", sanitizeCommentContent],
  ])("%s preserves full GFM markup and safe links", (_name, sanitizer) => {
    const out = sanitizer(gfmHtml);
    expect(out).toContain("<h1>H1</h1>");
    expect(out).toContain("<h6>H6</h6>");
    expect(out).toContain("<hr />");
    expect(out).toContain("<s>strike</s>");
    expect(out).toContain("<u>under</u>");
    expect(out).toContain('<code class="language-ts">const x = 1;</code>');
    expect(out).toContain('type="checkbox"');
    expect(out).toContain('contenteditable="false"');
    expect(out).toContain('start="2"');
    expect(out).toContain("<table><thead><tr>");
    expect(out).toContain('colspan="2"');
    expect(out).toContain('align="center"');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('href="/tasks/1"');
    expect(out).toContain('href="mailto:user@example.com"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain('data-type="mention"');
  });

  const xssVectors = [
    '<script>alert(1)</script><p>ok</p>',
    '<img src="x" onerror="alert(1)">',
    '<p onclick="alert(1)">click</p>',
    '<a href="javascript:alert(1)">js</a>',
    '<a href="data:text/html,<script>alert(1)</script>">data</a>',
    '<a href="//evil.example/phish">proto</a>',
    '<iframe src="https://evil.example"></iframe>',
    '<object data="https://evil.example"></object>',
    '<embed src="https://evil.example">',
    '<form action="https://evil.example"><input type="text"></form>',
    '<div style="position:fixed;inset:0;z-index:9999">overlay</div>',
  ];

  it.each(xssVectors)("blocks XSS vector in both sanitizers: %s", (vector) => {
    for (const sanitizer of [sanitizeRichTextDescription, sanitizeCommentContent]) {
      const out = sanitizer(vector);
      expect(out).not.toMatch(/<script/i);
      expect(out).not.toMatch(/<iframe/i);
      expect(out).not.toMatch(/<object/i);
      expect(out).not.toMatch(/<embed/i);
      expect(out).not.toMatch(/<form/i);
      expect(out).not.toMatch(/\bonerror=/i);
      expect(out).not.toMatch(/\bonclick=/i);
      expect(out).not.toMatch(/javascript:/i);
      expect(out).not.toMatch(/data:text\/html/i);
      expect(out).not.toContain("//evil.example");
      expect(out).not.toContain("position:fixed");
    }
  });

  it("strips inline style from descriptions while allowing only validated color on span in comments", () => {
    const html = '<span style="color:#1890ff;position:fixed">Colored</span>';
    expect(sanitizeRichTextDescription(html)).not.toContain("style");
    const commentOut = sanitizeCommentContent(html);
    expect(commentOut).toContain("color:#1890ff");
    expect(commentOut).not.toContain("position");
  });
});

describe("markdownToSafeHtml", () => {
  it("converts GFM Markdown (headings, tables, task lists, code blocks, links) and strips XSS", () => {
    const md = [
      "# Title",
      "",
      "- [x] Done",
      "- [ ] Todo",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "```ts",
      "const n = 1;",
      "```",
      "",
      "[Safe](https://example.com) [Bad](javascript:alert(1))",
      "",
      "<script>alert(1)</script>",
    ].join("\n");

    const html = markdownToSafeHtml(md, "description");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("<table>");
    expect(html).toContain("<th>A</th>");
    expect(html).toContain('<code class="language-ts">');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script");
  });

  it("returns empty string for blank input", () => {
    expect(markdownToSafeHtml("   ", "comment")).toBe("");
    expect(markdownToSafeHtml(null, "description")).toBe("");
  });
});

describe("MCP add_comment with GFM Markdown", () => {
  it("converts GFM Markdown to sanitized HTML before posting to /api/v1/task-comments", async () => {
    const api = {
      get: jest.fn(),
      post: jest.fn().mockResolvedValue({ id: "c-1" }),
      put: jest.fn(),
      del: jest.fn(),
    };
    const ctx = {
      api,
      auth: {
        connectionId: "conn-1",
        userId: "u-1",
        teamId: "t-1",
        organizationId: "o-1",
        scopes: ["read", "write"],
        clientName: "Test",
      },
    } as never;

    const taskId = "00000000-0000-0000-0000-000000000020";
    const res = await addComment.run(ctx, {
      task_id: taskId,
      content: "**Hello** `code`\n\n- [x] Check\n\n<script>alert(1)</script>",
    });

    expect(api.post).toHaveBeenCalledWith(
      "/api/v1/task-comments",
      expect.objectContaining({
        task_id: taskId,
        content: expect.stringContaining("<strong>Hello</strong>"),
      })
    );
    const postedBody = api.post.mock.calls[0][1] as { content: string };
    expect(postedBody.content).toContain("<code>code</code>");
    expect(postedBody.content).toContain('type="checkbox"');
    expect(postedBody.content).not.toContain("<script");
    expect(res.data).toMatchObject({ task_id: taskId, comment_id: "c-1" });
  });
});

describe("REST validators format=markdown support", () => {
  const makeRes = () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
    };
    return res;
  };

  it("taskCreateBodyValidator converts markdown when format=markdown and preserves html by default", () => {
    const next = jest.fn();
    const res = makeRes();
    const reqMd = {
      body: {
        name: "Task",
        project_id: "p-1",
        format: "markdown",
        description: "## Spec\n\n| K | V |\n| - | - |\n| a | b |\n<script>x()</script>",
      },
      query: {},
      user: { id: "u-1", team_id: "t-1" },
    } as never;

    taskCreateBodyValidator(reqMd, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect((reqMd as { body: { description: string } }).body.description).toContain("<h2>Spec</h2>");
    expect((reqMd as { body: { description: string } }).body.description).toContain("<table>");
    expect((reqMd as { body: { description: string } }).body.description).not.toContain("<script");

    const nextHtml = jest.fn();
    const reqHtml = {
      body: {
        name: "Task",
        project_id: "p-1",
        description: "<p>**Not markdown**</p><script>x()</script>",
      },
      query: {},
      user: { id: "u-1", team_id: "t-1" },
    } as never;
    taskCreateBodyValidator(reqHtml, res as never, nextHtml);
    expect(nextHtml).toHaveBeenCalledTimes(1);
    expect((reqHtml as { body: { description: string } }).body.description).toBe("<p>**Not markdown**</p>");
  });

  it("tasksBodyValidator converts markdown when format=markdown and rejects invalid format", () => {
    const next = jest.fn();
    const res = makeRes();
    const reqMd = {
      body: {
        name: "Task",
        priority_id: "pr-1",
        status_id: "st-1",
        project_id: "p-1",
        format: "markdown",
        description: "**Updated**",
      },
      query: {},
      user: { id: "u-1", team_id: "t-1" },
    } as never;

    tasksBodyValidator(reqMd, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect((reqMd as { body: { description: string } }).body.description).toContain("<strong>Updated</strong>");

    const nextBad = jest.fn();
    const resBad = makeRes();
    const reqBad = {
      body: {
        name: "Task",
        priority_id: "pr-1",
        status_id: "st-1",
        project_id: "p-1",
        format: "rst",
        description: "hi",
      },
      query: {},
      user: { id: "u-1", team_id: "t-1" },
    } as never;
    tasksBodyValidator(reqBad, resBad as never, nextBad);
    expect(nextBad).not.toHaveBeenCalled();
    expect(resBad.send).toHaveBeenCalledWith(expect.objectContaining({ body: null, message: "Invalid format" }));
  });

  it("taskCommentBodyValidator converts markdown when format=markdown and keeps html default", () => {
    const next = jest.fn();
    const res = makeRes();
    const reqMd = {
      body: {
        task_id: "t-1",
        format: "markdown",
        content: "- [x] Done\n<iframe src='https://evil.example'></iframe>",
      },
    } as never;
    taskCommentBodyValidator(reqMd, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect((reqMd as { body: { content: string } }).body.content).toContain('type="checkbox"');
    expect((reqMd as { body: { content: string } }).body.content).not.toContain("<iframe");

    const nextHtml = jest.fn();
    const reqHtml = {
      body: {
        task_id: "t-1",
        format: "html",
        content: "<p><b>Hi</b></p><script>alert(1)</script>",
      },
    } as never;
    taskCommentBodyValidator(reqHtml, res as never, nextHtml);
    expect(nextHtml).toHaveBeenCalledTimes(1);
    expect((reqHtml as { body: { content: string } }).body.content).toBe("<p><b>Hi</b></p>");
  });
});
