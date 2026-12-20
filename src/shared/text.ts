/** Case folding that treats the Turkish dotted and dotless i alike, so searches work in both languages. */
export const fold = (text: string): string => text.replace(/[İIı]/g, 'i').toLowerCase();

export const folderName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Every word of the query must appear somewhere in the fields. */
export function matchesWords(query: string, fields: (string | null)[]): boolean {
  const haystack = fold(fields.filter(Boolean).join('\n'));
  return fold(query).split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}
