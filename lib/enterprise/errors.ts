// An Enterprise workspace refusal with the status and message to show (and an optional code the UI acts on).

export class EnterpriseError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "EnterpriseError";
  }
}
