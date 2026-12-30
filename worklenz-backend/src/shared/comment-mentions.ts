/**
 * Replaces the `{N}` placeholders of a stored comment with the names of its mentions, in the markup
 * the clients render. A placeholder without a matching name is left as written.
 */
export function substituteMentionPlaceholders(content: string, names: string[]): string {
  return content.replace(/{(\d+)}/g, (placeholder, index) => {
    const name = names[Number(index)];
    return name === undefined ? placeholder : `<span class="mentions"> @${name} </span>`;
  });
}

/** Resolves the mentions of the latest comment in task list rows and drops the helper column. */
export function resolveLatestCommentMentions(
  rows: { latest_comment?: string | null; latest_comment_mentions?: string[] | null }[]
): void {
  for (const row of rows) {
    if (row.latest_comment) {
      row.latest_comment = substituteMentionPlaceholders(row.latest_comment, row.latest_comment_mentions || []);
    }
    delete row.latest_comment_mentions;
  }
}
