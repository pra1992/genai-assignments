export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export const VALIDATION_MESSAGES = {
  invalidType: "Only PDF allowed",
  tooLarge: "Maximum 5MB allowed",
  noFile: "Please select a file"
} as const;

export function validateResumeFile(file: File | null): string | null {
  if (!file) {
    return VALIDATION_MESSAGES.noFile;
  }
  const isPdf = file.name.toLowerCase().endsWith(".pdf") && file.type === "application/pdf";
  if (!isPdf) {
    return VALIDATION_MESSAGES.invalidType;
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return VALIDATION_MESSAGES.tooLarge;
  }
  return null;
}
