/** An error whose `code` crosses the extension boundary to the UI. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
