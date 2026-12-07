export const EMAIL_REGEX =
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

export const PHONE_REGEX =
  /(\+91[\-\s]?)?[0]?(91)?[789]\d{9}/;

export const EXPERIENCE_REGEX =
  /(\d+(?:\.\d+)?)\+?\s*(?:years?|yrs)/i;

export function extractEmail(text: string): string | null {
  return text.match(EMAIL_REGEX)?.[0] ?? null;
}

export function extractPhone(text: string): string | null {
  return text.match(PHONE_REGEX)?.[0] ?? null;
}

export function extractExperience(text: string): number | null {
  const match = text.match(EXPERIENCE_REGEX);
  return match ? Number(match[1]) : null;
}
