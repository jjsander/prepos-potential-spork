/**
 * RFC 9728 — OAuth Protected Resource Metadata
 * Required by Claude to discover auth configuration.
 * We declare no authorization_servers, signaling an authless server.
 * 
 * Served at: /.well-known/oauth-protected-resource
 * Netlify routes this via netlify.toml redirect below.
 */

const BASE_URL = process.env.URL || 'https://prepos-potential-spork.netlify.app';

export const handler = async () => ({
  statusCode: 200,
  headers: {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  },
  body: JSON.stringify({
    resource: `${BASE_URL}/.netlify/functions/mcp`,
    authorization_servers: [],
  }),
});
