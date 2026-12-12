import { SKILLS } from "../../../config/skills";

const TOKEN = /[\p{L}\p{N}]+/gu;

export const queryTokens = (text: string): string[] =>
  text.toLocaleLowerCase().match(TOKEN) ?? [];

const VOCABULARY = Array.from(new Set(SKILLS.flatMap((skill) => queryTokens(skill))));

function withinEdits(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[b.length] <= max;
}

export const allowedEdits = (token: string): number =>
  token.length >= 8 ? 2 : token.length >= 4 ? 1 : 0;

/** Same token, or a close typo of it (e.g. "seleniun" ~ "selenium"). */
export function tokensMatch(a: string, b: string): boolean {
  return a === b || withinEdits(a, b, Math.min(allowedEdits(a), allowedEdits(b)));
}

/** Replaces misspelled words with the closest known skill word; unknown words are kept. */
export function correctQuery(query: string): string {
  return query.replace(TOKEN, (word) => {
    const token = word.toLocaleLowerCase();
    if (VOCABULARY.includes(token)) return word;
    const edits = allowedEdits(token);
    if (edits === 0) return word;
    const match = VOCABULARY.find((candidate) => withinEdits(token, candidate, edits));
    return match ?? word;
  });
}
