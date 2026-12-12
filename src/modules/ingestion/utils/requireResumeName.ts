import { AppError } from "../../../middleware/AppError";

export function requireResumeName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) {
    throw new AppError(422, "RESUME_NAME_REQUIRED", "Resume name is required; review and provide a name");
  }
  return name.trim();
}
