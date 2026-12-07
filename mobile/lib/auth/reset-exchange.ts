// Runs a password-reset link's one-time code exchange only once, used by app/reset-password.tsx.
// Opening the link on a guest re-renders the reset screen mid-exchange (the reset session turns
// the guest's signedIn off and the root guards change), so the screen can ask for the same code
// twice. The second exchange would fail (the code is spent), so every caller with the same code
// shares the first result.

export type ExchangeResult<S> = { session: S | null; error: unknown };

/** Wraps `exchange` so the same code is exchanged at most once; a new code runs a new exchange. */
export function oncePerCode<S>(
  exchange: (code: string) => Promise<ExchangeResult<S>>,
): (code: string) => Promise<ExchangeResult<S>> {
  let last: { code: string; result: Promise<ExchangeResult<S>> } | null = null;
  return (code) => {
    if (last?.code !== code) {
      const result = exchange(code).catch((error: unknown) => ({ session: null, error }));
      last = { code, result };
    }
    return last.result;
  };
}
