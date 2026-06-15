/**
 * Auth is intentionally disabled — PrepOS is a private personal tool.
 * The Netlify URL is the only secret. Add OAuth here if this ever goes multi-user.
 */
export function authenticate(_headers) {
  return { ok: true };
}

export function unauthorized() {
  return {
    statusCode: 401,
    body: JSON.stringify({ error: 'Unauthorized' }),
  };
}

export function badRequest(message) {
  return {
    statusCode: 400,
    body: JSON.stringify({ error: message }),
  };
}

export function ok(data) {
  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}

export function serverError(error) {
  console.error(error);
  return {
    statusCode: 500,
    body: JSON.stringify({ error: error.message || 'Internal server error' }),
  };
}
