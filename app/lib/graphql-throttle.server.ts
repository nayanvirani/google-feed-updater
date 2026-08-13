// Shared cost-based throttle backoff for the Admin GraphQL API, used by both the
// metafieldsSet write path and the media (image) write path.

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Reads the Admin API's cost-based throttle status and backs off proportionally. */
export async function respectThrottle(response: Response) {
  try {
    const clone = response.clone();
    const json = (await clone.json()) as {
      extensions?: {
        cost?: {
          throttleStatus?: { currentlyAvailable: number; maximumAvailable: number; restoreRate: number };
        };
      };
    };
    const status = json.extensions?.cost?.throttleStatus;
    if (!status) return;

    const fractionAvailable = status.currentlyAvailable / status.maximumAvailable;
    if (fractionAvailable < 0.2) {
      // Getting close to the limit — wait long enough to meaningfully restore budget.
      await sleep(1000);
    }
  } catch {
    // Best-effort only; a parse failure here shouldn't abort the sync.
  }
}
