const STORAGE_KEY = "recruitbot.ingestedResumeHashes";

// Content hash, so renamed copies of the same resume are also detected.
export async function getFileFingerprint(file: File): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function loadIngestedFingerprints(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function saveIngestedFingerprints(fingerprints: string[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fingerprints));
  } catch {
    // Storage unavailable: duplicate protection falls back to the current session only.
  }
}
