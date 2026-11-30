export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly operation?: string;

  constructor(status: number, message: string, title = '', operation?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.title = title;
    this.operation = operation;
  }

  /** Builds an ApiError from a provider error body ({error: {message, code, title}}). */
  static fromBody(status: number, body: unknown, operation?: string): ApiError {
    const err = (body as { error?: { message?: string; title?: string } } | null)?.error;
    if (err && typeof err.message === 'string') {
      return new ApiError(status, err.message, err.title ?? '', operation);
    }
    const text = typeof body === 'string' && body ? body : `HTTP ${status}`;
    return new ApiError(status, text, '', operation);
  }
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}
