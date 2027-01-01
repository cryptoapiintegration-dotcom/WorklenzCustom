import db from "../config/db";

/**
 * Replaces the `{N}` placeholders of a stored comment with the names of its mentions, by default in
 * the markup the clients render. A placeholder without a matching name is left as written.
 */
export function substituteMentionPlaceholders(
  content: string,
  names: string[],
  render: (name: string) => string = name => `<span class="mentions"> @${name} </span>`
): string {
  return content.replace(/{(\d+)}/g, (placeholder, index) => {
    const name = names[Number(index)];
    return name === undefined ? placeholder : render(name);
  });
}

/**
 * Resolves the mentions of the latest comment in task list rows. The names are read separately and
 * only for comments that have placeholders, so that the list query itself stays unchanged: joining
 * them there made every list open slower, with or without comments.
 */
export async function resolveLatestCommentMentions(
  rows: { latest_comment_id?: string | null; latest_comment?: string | null }[]
): Promise<void> {
  const withMentions = rows.filter(row => row.latest_comment && /{\d+}/.test(row.latest_comment));
  if (withMentions.length === 0) return;

  const result = await db.query(
    `SELECT tcm.comment_id, JSON_AGG(tmiv.name ORDER BY tcm.mentioned_index) AS names
     FROM task_comment_mentions tcm
     LEFT JOIN team_member_info_view tmiv ON tcm.informed_by = tmiv.team_member_id
     WHERE tcm.comment_id = ANY($1::UUID[])
     GROUP BY tcm.comment_id`,
    [withMentions.map(row => row.latest_comment_id)]
  );
  const namesByComment = new Map<string, string[]>(
    result.rows.map((row: { comment_id: string; names: string[] }) => [row.comment_id, row.names])
  );
  for (const row of withMentions) {
    row.latest_comment = substituteMentionPlaceholders(
      row.latest_comment as string,
      namesByComment.get(row.latest_comment_id as string) || []
    );
  }
}
