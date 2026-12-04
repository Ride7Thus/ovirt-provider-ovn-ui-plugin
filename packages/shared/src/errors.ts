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

/**
 * The address of a provider "address taken" error: a port's fixed IP (400 "The
 * ip X specified is already in use on network N") or a load balancer VIP (409
 * "IP address X is already allocated in network N"). The address may belong
 * to a port GET /ports does not list, such as the metadata port of a network.
 */
export function takenIpOf(e: unknown): string | null {
  if (!(e instanceof ApiError)) return null;
  const m = /^The ip (\S+) specified is already in use on network/.exec(e.message) ?? /^IP address (\S+) is already allocated in network/.exec(e.message);
  return m ? m[1] : null;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}
