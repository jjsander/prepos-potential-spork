/**
 * PrepOS MCP Server
 * Exposes PrepOS tools to Claude via the Model Context Protocol.
 * 
 * Claude connects to: https://your-site.netlify.app/.netlify/functions/mcp
 * Auth: Authorization: Bearer <MCP_AUTH_TOKEN>
 */

import { ok, serverError } from './lib/auth.js';

const BASE_URL = process.env.URL || 'http://localhost:8888';
const FUNCTIONS = `${BASE_URL}/.netlify/functions`;

// ── Tool definitions (what Claude sees) ──────────────────────────────────────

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

// ── Tool execution router ─────────────────────────────────────────────────────

async function callFunction(fnName, method, params, body) {
  const url = new URL(`${FUNCTIONS}/${fnName}`);
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  });

  const res = await fetch(url.toString(), {
    method,
    headers: {
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  return res.json();
}

async function executeTool(toolName, input) {
  switch (toolName) {
    case 'search_recipes':
      return callFunction('recipes', 'GET', input, null);

    case 'get_recipe':
      return callFunction('recipes', 'GET', { id: input.id }, null);

    case 'create_recipe':
      return callFunction('recipes', 'POST', {}, input);

    case 'update_recipe':
      return callFunction('recipes', 'PUT', {}, input);

    case 'delete_recipe':
      return callFunction('recipes', 'DELETE', { id: input.id }, null);

    case 'add_comment':
      return callFunction('comments', 'POST', {}, input);

    case 'get_comments':
      return callFunction('comments', 'GET', { recipe_id: input.recipe_id }, null);

    case 'get_versions':
      return callFunction('versions', 'GET', { recipe_id: input.recipe_id }, null);

    case 'revert_version':
      return callFunction('versions', 'POST', {}, input);

    case 'suggest_recipes':
      return callFunction('suggest', 'GET', input, null);

    case 'upload_photo':
      return callFunction('photos', 'POST', {}, input);

    default:
      return { error: `Unknown tool: ${toolName}` };
  }
}

// ── MCP Protocol Handler ──────────────────────────────────────────────────────

export const handler = async (event) => {
  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
      },
      body: '',
    };
  }

  try {
    const request = JSON.parse(event.body || '{}');
    const { method, params, id } = request;

    // MCP: list available tools
    if (method === 'tools/list') {
      return ok({
        jsonrpc: '2.0',
        id,
        result: { tools: TOOLS },
      });
    }

    // MCP: execute a tool
    if (method === 'tools/call') {
      const { name, arguments: args } = params;
      const result = await executeTool(name, args || {});
      return ok({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        },
      });
    }

    // MCP: initialize handshake
    if (method === 'initialize') {
      return ok({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'PrepOS', version: '1.0.0' },
        },
      });
    }

    return ok({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: 'Method not found' },
    });
  } catch (err) {
    return serverError(err);
  }
};
