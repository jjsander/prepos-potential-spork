import { supabase } from './lib/supabase.js';
import { authenticate, unauthorized, badRequest, ok, serverError } from './lib/auth.js';

export const handler = async (event) => {
  const auth = authenticate(event.headers);
  if (!auth.ok) return unauthorized();

  const method = event.httpMethod;
  const params = event.queryStringParameters || {};
  const body = event.body ? JSON.parse(event.body) : {};

  try {
    // GET /recipes — search + filter
    if (method === 'GET' && !params.id) {
      return await searchRecipes(params);
    }

    // GET /recipes?id=xxx — single recipe
    if (method === 'GET' && params.id) {
      return await getRecipe(params.id);
    }

    // POST /recipes — create
    if (method === 'POST') {
      return await createRecipe(body);
    }

    // PUT /recipes — update (auto-versions)
    if (method === 'PUT') {
      if (!body.id) return badRequest('id is required for update');
      return await updateRecipe(body);
    }

    // DELETE /recipes?id=xxx
    if (method === 'DELETE') {
      if (!params.id) return badRequest('id is required for delete');
      return await deleteRecipe(params.id);
    }

    return badRequest('Method not supported');
  } catch (err) {
    return serverError(err);
  }
};

// ── Search ────────────────────────────────────────────────────────────────────

async function searchRecipes(params) {
  let query = supabase.from('recipes').select(
    'id, name, description, servings, calories, protein_g, fat_g, net_carbs_g, tags, times_made, last_made_at, current_version, body, created_at, updated_at'
  );

  // Full-text name search
  if (params.q) {
    query = query.ilike('name', `%${params.q}%`);
  }

  // Tag filter (any match)
  if (params.tags) {
    const tags = params.tags.split(',').map(t => t.trim());
    query = query.overlaps('tags', tags);
  }

  // Macro filters
  if (params.max_carbs) query = query.lte('net_carbs_g', parseFloat(params.max_carbs));
  if (params.min_protein) query = query.gte('protein_g', parseFloat(params.min_protein));
  if (params.max_calories) query = query.lte('calories', parseFloat(params.max_calories));

  // Made/never made
  if (params.never_made === 'true') query = query.eq('times_made', 0);
  if (params.never_made === 'false') query = query.gt('times_made', 0);

  // Days since last made
  if (params.not_made_in_days) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - parseInt(params.not_made_in_days));
    query = query.or(`last_made_at.is.null,last_made_at.lte.${cutoff.toISOString().split('T')[0]}`);
  }

  // Who liked it — searches comments in jsonb
  if (params.liked_by) {
    query = query.contains('body', {
      comments: [{ author: params.liked_by, liked: true }]
    });
  }

  // Sorting
  const sortMap = {
    protein: 'protein_g',
    carbs: 'net_carbs_g',
    calories: 'calories',
    last_made: 'last_made_at',
    name: 'name',
    created: 'created_at',
  };
  const sortCol = sortMap[params.sort] || 'name';
  const ascending = params.order !== 'desc';
  query = query.order(sortCol, { ascending, nullsFirst: false });

  // Limit
  query = query.limit(parseInt(params.limit) || 50);

  const { data, error } = await query;
  if (error) throw error;
  return ok({ recipes: data, count: data.length });
}

// ── Get single recipe ─────────────────────────────────────────────────────────

async function getRecipe(id) {
  const { data, error } = await supabase
    .from('recipes')
    .select('*')
    .eq('id', id)
    .single();

  if (error) throw error;
  if (!data) return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };
  return ok(data);
}

// ── Create ────────────────────────────────────────────────────────────────────

async function createRecipe(body) {
  const {
    name, description, servings = 1,
    calories, protein_g, fat_g, net_carbs_g, total_carbs_g,
    tags = [],
    ingredients = [], instructions = [], notes, photos = []
  } = body;

  if (!name) return badRequest('name is required');

  const recipeBody = {
    ingredients,
    instructions,
    comments: [],
    photos,
    ...(notes ? { notes } : {})
  };

  const { data, error } = await supabase
    .from('recipes')
    .insert({
      name, description, servings,
      calories, protein_g, fat_g, net_carbs_g, total_carbs_g,
      tags,
      body: recipeBody,
      current_version: 1
    })
    .select()
    .single();

  if (error) throw error;

  // Save initial version snapshot
  await saveVersion(data.id, 1, 'Initial version', data);

  return ok({ recipe: data, message: `Recipe "${name}" created successfully.` });
}

// ── Update (auto-version) ─────────────────────────────────────────────────────

async function updateRecipe(body) {
  const { id, change_note, ...updates } = body;

  // Fetch current recipe
  const { data: current, error: fetchError } = await supabase
    .from('recipes')
    .select('*')
    .eq('id', id)
    .single();

  if (fetchError) throw fetchError;
  if (!current) return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };

  const newVersion = current.current_version + 1;

  // Merge body (jsonb) carefully
  const updatedBody = updates.body
    ? { ...current.body, ...updates.body }
    : current.body;

  const { data, error } = await supabase
    .from('recipes')
    .update({
      ...updates,
      body: updatedBody,
      current_version: newVersion,
    })
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;

  // Snapshot this version
  await saveVersion(id, newVersion, change_note || 'Updated', data);

  return ok({ recipe: data, version: newVersion, message: `Recipe updated. Now at version ${newVersion}.` });
}

// ── Delete ────────────────────────────────────────────────────────────────────

async function deleteRecipe(id) {
  const { error } = await supabase.from('recipes').delete().eq('id', id);
  if (error) throw error;
  return ok({ message: 'Recipe deleted.' });
}

// ── Internal: save version snapshot ──────────────────────────────────────────

async function saveVersion(recipeId, versionNumber, changeNote, recipeData) {
  await supabase.from('recipe_versions').insert({
    recipe_id: recipeId,
    version_number: versionNumber,
    change_note: changeNote,
    name: recipeData.name,
    servings: recipeData.servings,
    calories: recipeData.calories,
    protein_g: recipeData.protein_g,
    fat_g: recipeData.fat_g,
    net_carbs_g: recipeData.net_carbs_g,
    total_carbs_g: recipeData.total_carbs_g,
    tags: recipeData.tags,
    snapshot: recipeData.body,
  });
}
