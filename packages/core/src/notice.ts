/**
 * A user-facing message with a stable code and parameters. `message` is plain English (used by the
 * CLI); front-ends with their own wording (the website's content/site.json) render from code + params.
 */
export interface Notice {
  code: string;
  params: Record<string, string | number>;
  message: string;
}

export function notice(code: string, params: Record<string, string | number>, message: string): Notice {
  return { code, params, message };
}
