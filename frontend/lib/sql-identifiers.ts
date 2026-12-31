export const sourceIdentifier = /^src_([a-f0-9]{32})(?:_v([1-9]\d*))?$/;

// These queries can carry notes and player names. Rewrite only whole SQL identifiers.
export function mapSqlIdentifiers(sql: string, replace: (name: string) => string | undefined) {
  if (/\$(?:\w*)\$|\/\*|\bE'/i.test(sql))
    throw new Error("This query uses complex SQL quoting. Update its source version in the notebook.");
  return sql.replace(/--[^\n\r]*|'(?:''|[^'])*'|"(?:""|[^"])*"|[\p{L}\p{N}_$]+/gu, token => {
    if (token.startsWith("'") || token.startsWith("--")) return token;
    const quoted = token.startsWith('"');
    const next = replace((quoted ? token.slice(1, -1) : token).toLowerCase());
    return next ? quoted ? `"${next}"` : next : token;
  });
}
