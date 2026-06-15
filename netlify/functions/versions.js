import { supabase } from './lib/supabase.js';
import { authenticate, unauthorized, badRequest, ok, serverError } from './lib/auth.js';

export const handler = async (event) => {
  const auth = authenticate(event.headers);
  if (!auth.ok) return unauthorized();

  const method = event.httpMethod;
  const params = event.queryStringParameters || {};
  const body = event.body ? JSON.parse(event.body) : {};

  try {
    // GET /versions?recipe_id=xxx — list version history
    if (method === 'GET' && !params.revert) {
      if (!params.recipe_id) return badRequest('recipe_id is required');
      return await getVersions(params.recipe_id);
    }

    // POST /versions/revert — revert to a specific version
    if (method === 'POST') {
      const { recipe_id, version_number } = body;
      if (!recipe_id) return badRequest('recipe_id is required');
      if (!version_number) return badRequest('version_number is required');
      return await revertToVersion(recipe_id, version_number);
    }

    return badRequest('Method not supported');
  } catch (err) {
    return serverError(err);
  }
};

async function getVersions(recipeId) {
  const { data, error } = await supabase
    .from('recipe_versions')
    .select('id, version_number, change_note, name, calories, protein_g, fat_g, net_carbs_g, tags, created_at')
    .eq('recipe_id', recipeId)
    .order('version_number', { ascending: false });

  if (error) throw error;
  return ok({ recipe_id: recipeId, versions: data });
}

async function revertToVersion(recipeId, versionNumber) {
  // Fetch the target version snapshot
  const { data: version, error: versionError } = await supabase
    .from('recipe_versions')
    .select('*')
    .eq('recipe_id', recipeId)
    .eq('version_number', versionNumber)
    .single();

  if (versionError) throw versionError;
  if (!version) return { statusCode: 404, body: JSON.stringify({ error: 'Version not found' }) };

  // Fetch current recipe to get current version number
  const { data: current, error: currentError } = await supabase
    .from('recipes')
    .select('current_version, body')
    .eq('id', recipeId)
    .single();

  if (currentError) throw currentError;

  const newVersion = current.current_version + 1;

  // Preserve comments from current version — don't lose feedback on revert
  const currentComments = current.body?.comments || [];
  const revertedBody = { ...version.snapshot, comments: currentComments };

  // Apply the reverted snapshot as a new version
  const { data, error } = await supabase
    .from('recipes')
    .update({
      name: version.name,
      servings: version.servings,
      calories: version.calories,
      protein_g: version.protein_g,
      fat_g: version.fat_g,
      net_carbs_g: version.net_carbs_g,
      total_carbs_g: version.total_carbs_g,
      tags: version.tags,
      body: revertedBody,
      current_version: newVersion,
    })
    .eq('id', recipeId)
    .select()
    .single();

  if (error) throw error;

  // Save the revert as a new version entry
  await supabase.from('recipe_versions').insert({
    recipe_id: recipeId,
    version_number: newVersion,
    change_note: `Reverted to version ${versionNumber}`,
    name: version.name,
    servings: version.servings,
    calories: version.calories,
    protein_g: version.protein_g,
    fat_g: version.fat_g,
    net_carbs_g: version.net_carbs_g,
    total_carbs_g: version.total_carbs_g,
    tags: version.tags,
    snapshot: revertedBody,
  });

  return ok({
    recipe: data,
    message: `Reverted to version ${versionNumber}. Now at version ${newVersion}. Comments preserved.`
  });
}
