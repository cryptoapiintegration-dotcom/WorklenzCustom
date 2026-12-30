import { sanitizeCommentContent, sanitizeRichTextDescription } from "../shared/utils";
import { markdownToSafeHtml } from "../shared/markdown";
import { addComment } from "../mcp/tools/add-comment";
import { createTask } from "../mcp/tools/create-task";
import { updateTask } from "../mcp/tools/update-task";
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
    '<a href="JaVaScRiPt:alert(1)">case</a>',
    '<a href="  javascript:alert(1)">space</a>',
    '<a href="java&#x09;script:alert(1)">tab-entity</a>',
    '<a href="j&#x61;vascript:alert(1)">hex-entity</a>',
    '<a href="vbscript:msgbox(1)">vb</a>',
    '<a href="data:text/html,<script>alert(1)</script>">data</a>',
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">data-b64</a>',
    '<a href="//evil.example/phish">proto</a>',
    '<a href="/\\evil.example/phish">backslash</a>',
    '<a href="foo/bar">rel-path</a>',
    '<a href="../admin">dotdot</a>',
    '<svg onload="alert(1)"><script>alert(1)</script></svg>',
    '<style>body{display:none}</style>',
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
      expect(out).not.toMatch(/<svg/i);
      expect(out).not.toMatch(/<style/i);
      expect(out).not.toMatch(/<iframe/i);
      expect(out).not.toMatch(/<object/i);
      expect(out).not.toMatch(/<embed/i);
      expect(out).not.toMatch(/<form/i);
      expect(out).not.toMatch(/<input(?![^>]*type="checkbox")/i);
      expect(out).not.toMatch(/\bonerror=/i);
      expect(out).not.toMatch(/\bonclick=/i);
      expect(out).not.toMatch(/\bonload=/i);
      expect(out).not.toMatch(/javascript:/i);
      expect(out).not.toMatch(/vbscript:/i);
      expect(out).not.toMatch(/data:text\/html/i);
      expect(out).not.toContain("//evil.example");
      expect(out).not.toContain("/\\evil.example");
      expect(out).not.toContain('href="foo/bar"');
      expect(out).not.toContain('href="../admin"');
      expect(out).not.toContain("position:fixed");
    }
  });

  it("forces checkbox disabled, label contenteditable=false, and rewrites target/rel on links", () => {
    const html =
      '<label contenteditable="true"><input type="checkbox" checked></label>' +
      '<input type="text" value="bad">' +
      '<a href="https://example.com" target="_self" rel="opener">ext</a>';

    for (const sanitizer of [sanitizeRichTextDescription, sanitizeCommentContent]) {
      const out = sanitizer(html);
      expect(out).toContain('contenteditable="false"');
      expect(out).not.toContain('contenteditable="true"');
      expect(out).toContain('type="checkbox"');
      expect(out).toContain("disabled");
      expect(out).not.toContain('type="text"');
      expect(out).toContain('target="_blank"');
      expect(out).not.toContain('target="_self"');
      expect(out).toContain('rel="noopener noreferrer nofollow"');
      expect(out).not.toContain('rel="opener"');
    }
  });

  it("restricts classes, table/list attributes, span data-type, span-only color styles, and control-char URLs", () => {
    const descHtml =
      '<div class="fixed inset-0"><table class="rich-table evil"><thead><tr>' +
      '<th align="left" colspan="2" rowspan="0">H</th></tr></thead>' +
      '<tbody><tr><td align="justify" colspan="-1" rowspan="101" style="color:red">C</td>' +
      '<td colspan="100" rowspan="100">Max</td></tr></tbody></table>' +
      '<pre class="language-ts rogue"><code class="language-js">x</code></pre>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">ok</li></ul>' +
      '<ol><li data-list="bullet">b</li><li data-list="checked">c</li><li data-list="evil">x</li></ol>' +
      '<span class="mention" data-type="mention" data-id="u1">@Alice</span>' +
      '<span data-type="taskItem">spoof</span>' +
      '<a href="java\tscript:alert(1)">tab</a>' +
      '<a href="\u0001javascript:alert(1)">ctrl</a>' +
      '<ul data-type="evil"><li data-type="bad" data-checked="maybe">no</li></ul></div>';

    const descOut = sanitizeRichTextDescription(descHtml);
    expect(descOut).not.toContain("fixed");
    expect(descOut).not.toContain("inset-0");
    expect(descOut).toContain('class="rich-table"');
    expect(descOut).not.toContain("evil");
    expect(descOut).toContain('class="language-ts"');
    expect(descOut).not.toContain("rogue");
    expect(descOut).toContain('class="language-js"');
    expect(descOut).toContain('align="left"');
    expect(descOut).toContain('colspan="2"');
    expect(descOut).toContain('colspan="100"');
    expect(descOut).toContain('rowspan="100"');
    expect(descOut).not.toContain('rowspan="0"');
    expect(descOut).not.toContain('rowspan="101"');
    expect(descOut).not.toContain('align="justify"');
    expect(descOut).not.toContain('colspan="-1"');
    expect(descOut).not.toContain("style=");
    expect(descOut).toContain('data-type="taskList"');
    expect(descOut).toContain('data-type="taskItem"');
    expect(descOut).toContain('data-checked="true"');
    expect(descOut).toContain('data-list="bullet"');
    expect(descOut).toContain('data-list="checked"');
    expect(descOut).not.toContain('data-list="evil"');
    expect(descOut).toContain('data-type="mention"');
    expect(descOut).not.toContain('<span data-type="taskItem">');
    expect(descOut).not.toContain("javascript:");
    expect(descOut).not.toContain('data-type="evil"');
    expect(descOut).not.toContain('data-type="bad"');
    expect(descOut).not.toContain('data-checked="maybe"');

    const commentOut = sanitizeCommentContent(
      '<span style="color: hsla(120, 50%, 50%, 0.5); position: fixed">ok</span>' +
      '<span data-type="evil">bad</span>' +
      '<td style="color: #fff">cell</td>'
    );
    expect(commentOut).toContain("hsla(120, 50%, 50%, 0.5)");
    expect(commentOut).not.toContain("position");
    expect(commentOut).not.toContain('data-type="evil"');
    expect(commentOut).not.toContain("#fff");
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
    expect(html).toContain('data-type="taskList"');
    expect(html).toContain('data-type="taskItem"');
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('data-checked="false"');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("disabled");
    expect(html).toContain("<table>");
    expect(html).toContain("<th>A</th>");
    expect(html).toContain('<code class="language-ts">');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<script");
  });

  it("supports comment target and breaks: true", () => {
    const html = markdownToSafeHtml("Line 1\nLine 2\n\n- [x] Task", "comment");
    expect(html).toContain("<br />");
    expect(html).toContain('data-type="taskList"');
    expect(html).toContain('data-type="taskItem"');
    expect(html).toContain('data-checked="true"');
  });

  it("returns empty string for blank input", () => {
    expect(markdownToSafeHtml("   ", "comment")).toBe("");
    expect(markdownToSafeHtml(null, "description")).toBe("");
  });

  it("renders unified TipTap taskList/taskItem DOM without duplicate checkboxes, handles nested and mixed lists", () => {
    const md = [
      "- [x] Checked item",
      "  - Nested plain",
      "  - [ ] Nested task",
      "- [ ] Unchecked item",
    ].join("\n");

    const html = markdownToSafeHtml(md, "description");
    expect(html).toContain('<ul class="rich-task-list" data-type="taskList">');
    expect(html).toContain('<li class="rich-task-item is-checked" data-type="taskItem" data-checked="true">');
    expect(html).toContain('<li class="rich-task-item" data-type="taskItem" data-checked="false">');
    expect(html).toContain('<label contenteditable="false"><input type="checkbox" disabled checked="checked" /></label>');
    expect(html).toContain('<div class="rich-task-item-content"><p>Checked item</p><ul>');
    // Ровно 3 чекбокса (2 верхнего уровня + 1 вложенный), без дублей от marked.
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);

    // Обычный список с вложенным taskList и <span data-type="taskItem"> не превращается в внешний taskList.
    const nestedMd = "- Plain outer\n  - [x] Inner task\n- Plain <span data-type=\"taskItem\">text</span>";
    const nestedHtml = markdownToSafeHtml(nestedMd, "description");
    expect(nestedHtml.startsWith("<ul>")).toBe(true);
    expect(nestedHtml).toContain('<ul class="rich-task-list" data-type="taskList">');

    // Смешанный список на одном уровне разбивается на смежные группы.
    const mixedMd = "- Plain 1\n- [x] Task 1\n- Plain 2";
    const mixedHtml = markdownToSafeHtml(mixedMd, "description");
    expect(mixedHtml).toMatch(
      /^<ul>\s*<li>Plain 1<\/li>\s*<\/ul>\s*<ul class="rich-task-list" data-type="taskList">\s*<li class="rich-task-item is-checked"[\s\S]*?<\/ul>\s*<ul>\s*<li>Plain 2<\/li>\s*<\/ul>$/
    );
  });
});

describe("MCP tools forward Markdown to REST with format=markdown", () => {
  const makeCtx = () => {
    const api = {
      get: jest.fn(),
      post: jest.fn(),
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
    return { api, ctx };
  };

  it("add_comment sends raw markdown with format=markdown and returns sanitized result.content", async () => {
    const { api, ctx } = makeCtx();
    const sanitizedHtml = "<p><strong>Hello</strong> <code>code</code></p>";
    api.post.mockResolvedValue({ id: "c-1", content: sanitizedHtml });

    const taskId = "00000000-0000-0000-0000-000000000020";
    const md = "**Hello** `code`\n\n- [x] Check";
    const res = await addComment.run(ctx, {
      task_id: taskId,
      content: md,
    });

    expect(api.post).toHaveBeenCalledWith(
      "/api/v1/task-comments",
      expect.objectContaining({
        task_id: taskId,
        content: md,
        format: "markdown",
      })
    );
    expect(res.data).toMatchObject({ task_id: taskId, comment_id: "c-1", content: sanitizedHtml });
  });

  it("add_comment rejects XSS-only input that sanitizes to empty string", async () => {
    const { api, ctx } = makeCtx();
    const taskId = "00000000-0000-0000-0000-000000000020";

    await expect(
      addComment.run(ctx, {
        task_id: taskId,
        content: "<script>alert(1)</script>",
      })
    ).rejects.toThrow("content must not be empty after sanitization.");
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    "![x](javascript:alert(1))",
    "<p><script>alert(1)</script></p>",
    "[](javascript:alert(1))",
  ])("add_comment rejects empty HTML wrapper after sanitization: %s", async (payload) => {
    const { api, ctx } = makeCtx();
    const taskId = "00000000-0000-0000-0000-000000000020";

    await expect(
      addComment.run(ctx, {
        task_id: taskId,
        content: payload,
      })
    ).rejects.toThrow("content must not be empty after sanitization.");
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    { md: "---", expectedTag: "<hr" },
    { md: "- [ ] todo", expectedTag: 'type="checkbox"' },
    { md: '<input type="checkbox">', expectedTag: 'type="checkbox"' },
  ])("add_comment accepts non-text element ($md) and falls back to sanitized content", async ({ md, expectedTag }) => {
    const { api, ctx } = makeCtx();
    api.post.mockResolvedValue({ id: "c-2" });
    const taskId = "00000000-0000-0000-0000-000000000020";

    const res = await addComment.run(ctx, {
      task_id: taskId,
      content: md,
    });

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(res.data).toMatchObject({ task_id: taskId, comment_id: "c-2" });
    expect((res.data as { content: string }).content).toContain(expectedTag);
    expect((res.data as { content: string }).content).not.toBe(md);
  });

  it("create_task sends raw markdown with format=markdown", async () => {
    const { api, ctx } = makeCtx();
    const projectId = "00000000-0000-0000-0000-000000000001";
    api.get.mockResolvedValue([{ id: "st-1", name: "To Do", category_name: "Todo", is_done: false }]);
    api.post.mockResolvedValue({ task: { id: "t-1", name: "Task" } });

    await createTask.run(ctx, {
      project_id: projectId,
      name: "Task",
      description: "# Heading\n\n- [ ] Item",
    });

    expect(api.post).toHaveBeenCalledWith(
      "/api/v1/tasks",
      expect.objectContaining({
        description: "# Heading\n\n- [ ] Item",
        format: "markdown",
      })
    );
  });

  it("update_task sends format=markdown only when description is provided", async () => {
    const { api, ctx } = makeCtx();
    const projectId = "00000000-0000-0000-0000-000000000001";
    const taskId = "00000000-0000-0000-0000-000000000002";
    api.get.mockResolvedValue({
      task: {
        id: taskId,
        project_id: projectId,
        name: "Old",
        description: "<p>Existing HTML</p>",
        status_id: "st-1",
        priority_id: "pr-1",
        start_date: null,
        end_date: null,
        total_hours: 0,
        total_minutes: 0,
        assignees: [],
      },
    });
    api.put.mockResolvedValue({});

    await updateTask.run(ctx, {
      task_id: taskId,
      project_id: projectId,
      description: "**New**",
    });
    expect(api.put).toHaveBeenCalledWith(
      `/api/v1/tasks/${taskId}?inline=true`,
      expect.objectContaining({ description: "**New**", format: "markdown" })
    );

    api.put.mockClear();
    await updateTask.run(ctx, {
      task_id: taskId,
      project_id: projectId,
      name: "Renamed",
    });
    const putPayload = api.put.mock.calls[0][1] as Record<string, unknown>;
    expect(putPayload.description).toBe("<p>Existing HTML</p>");
    expect(putPayload.format).toBeUndefined();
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

    // Пост-рендер переполнение > 4000 символов при коротком исходном Markdown.
    const mdOverflow = Array.from({ length: 40 }, () => "- [x] item").join("\n");
    expect(mdOverflow.length).toBeLessThanOrEqual(4000);
    const nextOverflow = jest.fn();
    const resOverflow = makeRes();
    tasksBodyValidator(
      {
        body: {
          name: "Task",
          priority_id: "pr-1",
          status_id: "st-1",
          project_id: "p-1",
          format: "markdown",
          description: mdOverflow,
        },
        query: {},
        user: { id: "u-1", team_id: "t-1" },
      } as never,
      resOverflow as never,
      nextOverflow
    );
    expect(nextOverflow).not.toHaveBeenCalled();
    expect(resOverflow.send).toHaveBeenCalledWith(
      expect.objectContaining({ body: null, message: "Task description length exceeded!" })
    );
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

  it("taskCommentBodyValidator rejects post-conversion overflow >5000 chars, non-string content, and invalid format", () => {
    // 1000 строк вида "- [x] a" (~7000 байт в Markdown не поместятся, но 650 строк "- [x] a\n" = 4550 символов <= 5000,
    // а после конвертации в HTML с data-type/disabled каждый пункт > 90 символов => > 5000 символов).
    const mdOverflow = Array.from({ length: 120 }, () => "- [x] item").join("\n");
    expect(mdOverflow.length).toBeLessThanOrEqual(5000);

    const nextOverflow = jest.fn();
    const resOverflow = makeRes();
    taskCommentBodyValidator(
      { body: { task_id: "t-1", format: "markdown", content: mdOverflow } } as never,
      resOverflow as never,
      nextOverflow
    );
    expect(nextOverflow).not.toHaveBeenCalled();
    expect(resOverflow.send).toHaveBeenCalledWith(
      expect.objectContaining({ body: null, message: "Message length exceeded" })
    );

    const nextNonString = jest.fn();
    const resNonString = makeRes();
    taskCommentBodyValidator(
      { body: { task_id: "t-1", content: { evil: true } } } as never,
      resNonString as never,
      nextNonString
    );
    expect(nextNonString).not.toHaveBeenCalled();
    expect(resNonString.send).toHaveBeenCalledWith(
      expect.objectContaining({ body: null, message: "Invalid content" })
    );

    const nextBadFmt = jest.fn();
    const resBadFmt = makeRes();
    taskCommentBodyValidator(
      { body: { task_id: "t-1", format: "rst", content: "hi" } } as never,
      resBadFmt as never,
      nextBadFmt
    );
    expect(nextBadFmt).not.toHaveBeenCalled();
    expect(resBadFmt.send).toHaveBeenCalledWith(
      expect.objectContaining({ body: null, message: "Invalid format" })
    );

    // XSS-only ввод без вложений отклоняется, но пустой текст с вложением разрешён для UI.
    const nextXssOnly = jest.fn();
    const resXssOnly = makeRes();
    taskCommentBodyValidator(
      { body: { task_id: "t-1", format: "markdown", content: "<script>alert(1)</script>", attachments: [] } } as never,
      resXssOnly as never,
      nextXssOnly
    );
    expect(nextXssOnly).not.toHaveBeenCalled();
    expect(resXssOnly.send).toHaveBeenCalledWith(
      expect.objectContaining({ body: null, message: "Comment content must not be empty" })
    );

    const nextWithAttachment = jest.fn();
    const resWithAttachment = makeRes();
    taskCommentBodyValidator(
      { method: "POST", body: { task_id: "t-1", content: "", attachments: [{ file_name: "a.png" }] } } as never,
      resWithAttachment as never,
      nextWithAttachment
    );
    expect(nextWithAttachment).toHaveBeenCalledTimes(1);
  });

  it.each([
    { format: "markdown", content: "![x](javascript:alert(1))" },
    { format: "html", content: "<p><script>alert(1)</script></p>" },
    { format: "markdown", content: "[](javascript:alert(1))" },
  ])("taskCommentBodyValidator rejects empty HTML wrapper on POST/PUT: $content", ({ format, content }) => {
    for (const method of ["POST", "PUT"] as const) {
      const next = jest.fn();
      const res = makeRes();
      taskCommentBodyValidator(
        { method, body: { task_id: "t-1", format, content, attachments: [] } } as never,
        res as never,
        next
      );
      expect(next).not.toHaveBeenCalled();
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ body: null, message: "Comment content must not be empty" })
      );
    }
  });

  it.each([
    { format: "html", content: "<hr>", expected: "<hr" },
    { format: "markdown", content: "- [ ] todo", expected: 'type="checkbox"' },
    { format: "html", content: '<input type="checkbox">', expected: 'type="checkbox"' },
  ])("taskCommentBodyValidator accepts non-text element ($content)", ({ format, content, expected }) => {
    const next = jest.fn();
    const res = makeRes();
    const req = { method: "POST", body: { task_id: "t-1", format, content, attachments: [] } } as never;
    taskCommentBodyValidator(req, res as never, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect((req as { body: { content: string } }).body.content).toContain(expected);
  });

  it.each([
    { attachments: undefined, accepted: true },
    { attachments: null, accepted: true },
    { attachments: { file_name: "a.png" }, accepted: false },
    { attachments: '[{"file_name":"a.png"}]', accepted: false },
  ])("taskCommentBodyValidator checks the attachments shape on POST: $attachments", ({ attachments, accepted }) => {
    const next = jest.fn();
    const res = makeRes();
    taskCommentBodyValidator(
      { method: "POST", body: { task_id: "t-1", content: "hi", attachments } } as never,
      res as never,
      next
    );
    expect(next).toHaveBeenCalledTimes(accepted ? 1 : 0);
    if (!accepted) {
      expect(res.send).toHaveBeenCalledWith(
        expect.objectContaining({ done: false, message: "Invalid attachments" })
      );
    }
  });

  it("taskCommentBodyValidator rejects empty content on POST without attachments, but allows it on PUT for DB attachment/soft-delete check", () => {
    const nextPost = jest.fn();
    const resPost = makeRes();
    taskCommentBodyValidator(
      { method: "POST", body: { task_id: "t-1", content: "" } } as never,
      resPost as never,
      nextPost
    );
    expect(nextPost).not.toHaveBeenCalled();
    expect(resPost.send).toHaveBeenCalledWith(
      expect.objectContaining({ body: null, message: "Comment content must not be empty" })
    );

    const nextPut = jest.fn();
    const resPut = makeRes();
    taskCommentBodyValidator(
      { method: "PUT", body: { task_id: "t-1", content: "" } } as never,
      resPut as never,
      nextPut
    );
    expect(nextPut).toHaveBeenCalledTimes(1);
  });
});
