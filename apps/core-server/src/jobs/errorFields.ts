/** An error as log fields: the logger writes an `Error` object as `{}`, which hides why a job failed. */
export const errorFields = (error: unknown) => ({
  error: error instanceof Error ? error.message : String(error),
  ...(error instanceof Error && error.stack && { stack: error.stack }),
});
