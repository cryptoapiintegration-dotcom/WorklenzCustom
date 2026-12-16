import { htmlToPlainText, sanitizePlainText, toActivityLogPlainText } from "../shared/utils";

describe("sanitizePlainText", () => {
  it("strips tags and escapes HTML-sensitive text", () => {
    expect(sanitizePlainText("<b>Task</b> & item")).toBe("Task &amp; item");
  });

  it("keeps entity-encoded markup inert for HTML email sinks", () => {
    const encodedMarkup = "&lt;img src=x&gt;";

    expect(sanitizePlainText(encodedMarkup)).toBe(encodedMarkup);
  });
});

describe("toActivityLogPlainText", () => {
  it("does not store decoded markup characters from entity-encoded payloads", () => {
    const stored = toActivityLogPlainText("&lt;img src=x onerror=alert(1)&gt;");
    expect(stored).toBe("&lt;img src=x onerror=alert(1)&gt;");
    expect(stored).not.toMatch(/</);
  });

  it("strips rich comment HTML while keeping escaped plain text", () => {
    expect(toActivityLogPlainText("<p>Hello <strong>world</strong></p>")).toBe("Hello world");
    expect(toActivityLogPlainText("<p>A &amp; B</p>")).toBe("A &amp; B");
  });

  it("extracts readable text from GFM tables, headings, and code blocks", () => {
    const html =
      "<h2>Title</h2>" +
      "<table><thead><tr><th>Col1</th><th>Col2</th></tr></thead>" +
      "<tbody><tr><td>Val1</td><td>Val2</td></tr></tbody></table>" +
      "<pre><code>const a = 1;</code></pre><p>Done</p>";
    expect(toActivityLogPlainText(html)).toBe("Title Col1 Col2 Val1 Val2 const a = 1; Done");
  });
});

describe("htmlToPlainText", () => {
  it("separates table cells, headings, horizontal rules, and code blocks with spaces", () => {
    const html =
      "<h1>Heading</h1>" +
      "<table><thead><tr><th>Name</th><th>Status</th></tr></thead>" +
      "<tbody><tr><td>Task</td><td>Open</td></tr></tbody></table>" +
      "<hr><pre><code>line1\nline2</code></pre><div>Footer</div>";
    expect(htmlToPlainText(html)).toBe("Heading Name Status Task Open line1 line2 Footer");
  });

  it("preserves line breaks when preserveWhitespace is true", () => {
    const html = "<pre><code>line1\nline2</code></pre>";
    expect(htmlToPlainText(html, true)).toBe("line1\nline2");
  });
});
