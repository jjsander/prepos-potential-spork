import { supabase } from './lib/supabase.js';
import { authenticate, unauthorized, badRequest, ok, serverError } from './lib/auth.js';

export const handler = async (event) => {
  const auth = authenticate(event.headers);
  if (!auth.ok) return unauthorized();

  const method = event.httpMethod;
  const params = event.queryStringParameters || {};
  const body = event.body ? JSON.parse(event.body) : {};

  try {
    // GET /comments?recipe_id=xxx — get all comments for a recipe
    if (method === 'GET') {
      if (!params.recipe_id) return badRequest('recipe_id is required');
      return await getComments(params.recipe_id);
    }

    // POST /comments — add a comment
    if (method === 'POST') {
      const { recipe_id, author, text, liked } = body;
      if (!recipe_id) return badRequest('recipe_id is required');
      if (!author) return badRequest('author is required');
      if (!text) return badRequest('text is required');
      return await addComment(recipe_id, { author, text, liked });
    }

    // DELETE /comments — remove a comment by index
    if (method === 'DELETE') {
      const { recipe_id, comment_index } = body;
      if (!recipe_id) return badRequest('recipe_id is required');
      if (comment_index === undefined) return badRequest('comment_index is required');
      return await deleteComment(recipe_id, comment_index);
    }

    return badRequest('Method not supported');
  } catch (err) {
    return serverError(err);
  }
};

async function getComments(recipeId) {
  const { data, error } = await supabase
    .from('recipes')
    .select('id, name, body')
    .eq('id', recipeId)
    .single();

  if (error) throw error;
  if (!data) return { statusCode: 404, body: JSON.stringify({ error: 'Recipe not found' }) };

  const comments = data.body?.comments || [];
  return ok({ recipe_id: recipeId, recipe_name: data.name, comments });
}

async function addComment(recipeId, comment) {
  // Fetch current body
  const { data: current, error: fetchError } = await supabase
    .from('recipes')
    .select('body')
    .eq('id', recipeId)
    .single();

  if (fetchError) throw fetchError;

  const newComment = {
    author: comment.author,
    text: comment.text,
    liked: comment.liked ?? null, // true / false / null (neutral)
    date: new Date().toISOString().split('T')[0],
  };

  const updatedComments = [...(current.body?.comments || []), newComment];

  const { error } = await supabase
    .from('recipes')
    .update({
      body: { ...current.body, comments: updatedComments }
    })
    .eq('id', recipeId);

  if (error) throw error;
  return ok({ message: `Comment from ${comment.author} added.`, comment: newComment });
}

async function deleteComment(recipeId, commentIndex) {
  const { data: current, error: fetchError } = await supabase
    .from('recipes')
    .select('body')
    .eq('id', recipeId)
    .single();

  if (fetchError) throw fetchError;

  const comments = current.body?.comments || [];
  if (commentIndex < 0 || commentIndex >= comments.length) {
    return badRequest('comment_index out of range');
  }

  comments.splice(commentIndex, 1);

  const { error } = await supabase
    .from('recipes')
    .update({ body: { ...current.body, comments } })
    .eq('id', recipeId);

  if (error) throw error;
  return ok({ message: 'Comment removed.' });
}
