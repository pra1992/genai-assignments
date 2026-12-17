import { SKILLS } from "../../../config/skills";

function skillPattern(skill: string): RegExp {
  const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}

export function requestedSkillMentions(query: string): string[] {
  if (/\b(?:or|without|excluding|exclude|except|not|no)\b/i.test(query)) return [];

  const matches = SKILLS.flatMap((skill) =>
    Array.from(query.matchAll(skillPattern(skill)), (match) => ({
      skill, start: match.index, end: match.index + match[0].length
    }))
  ).sort((a, b) => (b.end - b.start) - (a.end - a.start));
  const selected: typeof matches = [];
  for (const match of matches) {
    if (!selected.some((other) => match.start < other.end && match.end > other.start)) {
      selected.push(match);
    }
  }
  const skills = [...new Set(selected.sort((a, b) => a.start - b.start).map((match) => match.skill))];
  return skills.length >= 2 ? skills : [];
}

export function findSkillMentions(text: string, requestedSkills: string[]): string[] {
  return requestedSkills.filter((skill) => skillPattern(skill).test(text));
}
