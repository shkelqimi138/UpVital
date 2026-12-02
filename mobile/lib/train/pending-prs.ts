// New PRs from a save, handed to the screen that opens next (finishing a workout replaces the live
// screen with the saved workout, which then shows the "New PR!" sheet). In memory only: if the
// app is killed in between, the PRs are still saved — only the celebration is skipped.
import type { NewPr } from "../api/training-sessions";

const pending = new Map<string, NewPr[]>();

export function setPendingPrs(sessionId: string, prs: NewPr[]): void {
  if (prs.length > 0) pending.set(sessionId, prs);
}

/** The PRs waiting for this session (once — they're removed). */
export function takePendingPrs(sessionId: string): NewPr[] {
  const prs = pending.get(sessionId) ?? [];
  pending.delete(sessionId);
  return prs;
}
