import { ApiError } from "./api";

/** One readable sentence for any error, including Zod field issues. */
export function errorText(err: unknown) {
  if (err instanceof ApiError) {
    const issues = (err.details.issues as { message: string }[] | undefined)?.map((i) => i.message);
    return issues?.length ? issues.join(". ") : err.message;
  }
  return "Something went wrong. Please try again.";
}

export function errorCode(err: unknown) {
  return err instanceof ApiError ? err.code : null;
}
