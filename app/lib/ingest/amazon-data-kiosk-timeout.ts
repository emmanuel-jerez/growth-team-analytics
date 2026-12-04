const DATA_KIOSK_TIMEOUT_PATTERN =
  /\bData Kiosk query ([^\s]+) did not finish within \d+(?:\.\d+)?s\./;

export function extractTimedOutDataKioskQueryId(
  message: string,
): string | null {
  const match = DATA_KIOSK_TIMEOUT_PATTERN.exec(message);
  const queryId = match?.[1];
  return queryId ?? null;
}
