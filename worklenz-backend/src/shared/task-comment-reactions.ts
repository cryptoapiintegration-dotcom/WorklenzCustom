// The six original reactions are stored under their keys; any other reaction is stored as the emoji.
const NAMED_REACTIONS = new Map([
  ["like", "👍"],
  ["love", "❤"],
  ["celebrate", "🎉"],
  ["support", "💪"],
  ["insightful", "💡"],
  ["curious", "🤔"]
]);

// Built from a string: exactly one emoji recommended for general interchange.
const SINGLE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

/** The value to store for a requested reaction, or null if it is not a reaction. */
export function normalizeReaction(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (NAMED_REACTIONS.has(value)) return value;

  const bare = value.replace(/\uFE0F/g, "");
  for (const [key, emoji] of NAMED_REACTIONS) {
    if (emoji === bare) return key;
  }
  return SINGLE_EMOJI.test(value) ? value : null;
}
