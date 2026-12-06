/**
 * Convert user input into a safe FTS5 query. Every token is quoted, so
 * punctuation cannot become an FTS operator.
 */
export function toFtsQuery(query: string): string {
  const tokens = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return tokens.map((token) => `"${token.replaceAll('"', '""')}"`).join(" AND ");
}
