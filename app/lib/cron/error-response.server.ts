const ERROR_MESSAGE_MAX_LENGTH = 500;

export function logCronRouteError(routeName: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  const truncated =
    message.length > ERROR_MESSAGE_MAX_LENGTH
      ? `${message.slice(0, ERROR_MESSAGE_MAX_LENGTH)}...`
      : message;

  console.error(`[cron/${routeName}] failed: ${truncated}`);
}
