/**
 * PrepOS MCP Server — Cloudflare Workers compatible
 *
 * Implements MCP Streamable HTTP (stateless) transport.
 * Tool calls are dispatched directly to the other function handlers
 * (no HTTP round-trip needed in Workers).
 */

import { handler as recipesHandler }  from './recipes.js';
import { handler as commentsHandler }  from './comments.js';
import { handler as versionsHandler }  from './versions.js';
import { handler as suggestHandler }   from './suggest.js';
import { handler as photosHandler }    from './photos.js';

// ── Tool definitions ──────────────────────────────────────────────────────────

const TOOLS = [
  {
    name: 'search_recipes',
    description: 'Search and filter recipes by name, tags, macros, who liked it, or whether they\'ve been made before.',
    inputSchema: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Name search (partial match)' },
        tags: { type: 'string', description: 'Comma-separated tags e.g. "meal-prep,cut-friendly"' },
        max_carbs: { type: 'number', description: 'Maximum net carbs (g) per serving' },
        min_protein: { type: 'number', description: 'Minimum protein (g) per serving' },
        max_calories: { type: 'number', description: 'Maximum calories per serving' },
        never_made: { type: 'boolean', description: 'If true, only recipes never cooked before' },
        not_made_in_days: { type: 'number', description: 'Only recipes not made in this many days' },
        liked_by: { type: 'string', description: 'Filter to recipes liked by this person (e.g. "Jack")' },
        sort: { type: 'string', enum: ['protein', 'carbs', 'calories', 'last_made', 'name', 'created'] },
        order: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'number', description: 'Max results (default 50)' },
      },
    },
  },
  {
    name: 'get_recipe',
    description: 'Get full details of a single recipe by ID, including ingredients, instructions, comments, and photos.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Recipe UUID' },
      },
    },
  },
  {
    name: 'create_recipe',
    description: 'Create a new recipe. Provide structured data including macros, ingredients, and instructions.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        servings: { type: 'number' },
        calories: { type: 'number', description: 'Per serving' },
        protein_g: { type: 'number', description: 'Per serving' },
        fat_g: { type: 'number', description: 'Per serving' },
        net_carbs_g: { type: 'number', description: 'Per serving' },
        total_carbs_g: { type: 'number', description: 'Per serving' },
        tags: { type: 'array', items: { type: 'string' }, description: 'e.g. ["meal-prep", "cut-friendly", "school-lunch"]' },
        ingredients: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              item: { type: 'string' },
              amount: { type: 'number' },
              unit: { type: 'string' },
            },
          },
        },
        instructions: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
      },
    },
  },
  {
    name: 'update_recipe',
    description: 'Update an existing recipe. Automatically creates a new version snapshot. Provide only fields you want to change.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
        change_note: { type: 'string', description: 'What changed in this version e.g. "reduced oil, added lime"' },
        name: { type: 'string' },
        description: { type: 'string' },
        servings: { type: 'number' },
        calories: { type: 'number' },
        protein_g: { type: 'number' },
        fat_g: { type: 'number' },
        net_carbs_g: { type: 'number' },
        tags: { type: 'array', items: { type: 'string' } },
        body: {
          type: 'object',
          description: 'Partial body update — will be merged with existing. Include ingredients, instructions, or notes.',
        },
      },
    },
  },
  {
    name: 'delete_recipe',
    description: 'Permanently delete a recipe and all its versions.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string' },
      },
    },
  },
  {
    name: 'add_comment',
    description: 'Add a comment or feedback to a recipe. Use to log who liked it, who didn\'t, and what to change.',
    inputSchema: {
      type: 'object',
      required: ['recipe_id', 'author', 'text'],
      properties: {
        recipe_id: { type: 'string' },
        author: { type: 'string', description: 'Person\'s name e.g. "Jack", "Emma", "Jonathan"' },
        text: { type: 'string', description: 'The comment or feedback' },
        liked: { type: 'boolean', description: 'true = liked it, false = didn\'t like it, omit for neutral' },
      },
    },
  },
  {
    name: 'get_comments',
    description: 'Get all comments and feedback for a recipe.',
    inputSchema: {
      type: 'object',
      required: ['recipe_id'],
      properties: {
        recipe_id: { type: 'string' },
      },
    },
  },
  {
    name: 'get_versions',
    description: 'Get the version history of a recipe.',
    inputSchema: {
      type: 'object',
      required: ['recipe_id'],
      properties: {
        recipe_id: { type: 'string' },
      },
    },
  },
  {
    name: 'revert_version',
    description: 'Revert a recipe to a previous version. Comments are always preserved.',
    inputSchema: {
      type: 'object',
      required: ['recipe_id', 'version_number'],
      properties: {
        recipe_id: { type: 'string' },
        version_number: { type: 'number' },
      },
    },
  },
  {
    name: 'suggest_recipes',
    description: 'Get recipe suggestions based on rotation gaps, dietary mode, or who liked them. Great for weekend meal prep planning.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['all', 'never_made', 'rotation', 'cut', 'bulk', 'school_lunch'],
          description: 'Suggestion mode. "rotation" finds recipes not made recently. "never_made" surfaces untried recipes.',
        },
        max_carbs: { type: 'number' },
        min_protein: { type: 'number' },
        tags: { type: 'string', description: 'Comma-separated tags to filter by' },
        liked_by: { type: 'string', description: 'Only suggest recipes liked by this person' },
        not_made_in_days: { type: 'number', description: 'For rotation mode: how many days counts as "stale" (default 14)' },
        limit: { type: 'number', description: 'Number of suggestions (default 10)' },
      },
    },
  },
  {
    name: 'upload_photo',
    description: 'Upload a photo to a recipe. Provide the image as a base64-encoded string.',
    inputSchema: {
      type: 'object',
      required: ['recipe_id', 'photo_base64'],
      properties: {
        recipe_id: { type: 'string' },
        photo_base64: { type: 'string', description: 'Base64-encoded image data' },
        mime_type: { type: 'string', enum: ['image/jpeg', 'image/png', 'image/webp'], description: 'Default: image/jpeg' },
        caption: { type: 'string', description: 'Optional caption e.g. "batch #1, June 2026"' },
      },
    },
  },
];

// ── Adapter: call a Netlify-style handler directly ────────────────────────────

async function callHandler(handler, httpMethod, queryStringParameters = {}, body = null) {
  const event = {
    httpMethod,
    queryStringParameters: Object.fromEntries(
      Object.entries(queryStringParameters)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => [k, String(v)])
    ),
    body: body ? JSON.stringify(body) : null,
    headers: {},
  };
  const result = await handler(event);
  return JSON.parse(result.body);
}

// ── Tool dispatch ─────────────────────────────────────────────────────────────

async function executeTool(name, input) {
  switch (name) {
    case 'search_recipes':
      return callHandler(recipesHandler, 'GET', input, null);

    case 'get_recipe':
      return callHandler(recipesHandler, 'GET', { id: input.id }, null);

    case 'create_recipe':
      return callHandler(recipesHandler, 'POST', {}, input);

    case 'update_recipe':
      return callHandler(recipesHandler, 'PUT', {}, input);

    case 'delete_recipe':
      return callHandler(recipesHandler, 'DELETE', { id: input.id }, null);

    case 'add_comment':
      return callHandler(commentsHandler, 'POST', {}, input);

    case 'get_comments':
      return callHandler(commentsHandler, 'GET', { recipe_id: input.recipe_id }, null);

    case 'get_versions':
      return callHandler(versionsHandler, 'GET', { recipe_id: input.recipe_id }, null);

    case 'revert_version':
      return callHandler(versionsHandler, 'POST', {}, input);

    case 'suggest_recipes':
      return callHandler(suggestHandler, 'GET', input, null);

    case 'upload_photo':
      return callHandler(photosHandler, 'POST', {}, input);

    default:
      return { error: `Unknown tool: ${name}` };
  }
}

// ── MCP message handler ───────────────────────────────────────────────────────

async function handleMcpMessage(message) {
  const { id, method, params } = message;

  try {
    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0', id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'PrepOS', version: '1.0.0' },
          },
        };

      case 'tools/list':
        return {
          jsonrpc: '2.0', id,
          result: { tools: TOOLS },
        };

      case 'tools/call': {
        const { name, arguments: args } = params;
        const result = await executeTool(name, args || {});
        return {
          jsonrpc: '2.0', id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        };
      }

      case 'notifications/initialized':
        return null;

      default:
        return {
          jsonrpc: '2.0', id,
          error: { code: -32601, message: `Method not found: ${method}` },
        };
    }
  } catch (err) {
    console.error(`[prepos-mcp] Error (${method}):`, err.message);
    return {
      jsonrpc: '2.0', id,
      error: { code: -32603, message: err.message },
    };
  }
}

// ── Request handler (Web Request API) ────────────────────────────────────────

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      },
    });
  }

  if (req.method === 'GET') {
    return new Response('', {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return new Response('Invalid JSON', { status: 400 });
  }

  const messages = Array.isArray(body) ? body : [body];
  const responses = (await Promise.all(messages.map(handleMcpMessage))).filter(Boolean);
  const responseBody = Array.isArray(body) ? responses : responses[0];

  return new Response(JSON.stringify(responseBody), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
