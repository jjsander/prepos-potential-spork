import { supabase } from './lib/supabase.js';
import { authenticate, unauthorized, badRequest, ok, serverError } from './lib/auth.js';

export const handler = async (event) => {
  const auth = authenticate(event.headers);
  if (!auth.ok) return unauthorized();

  if (event.httpMethod !== 'GET') return badRequest('Method not supported');

  const params = event.queryStringParameters || {};

  try {
    return await suggest(params);
  } catch (err) {
    return serverError(err);
  }
};

async function suggest(params) {
  const {
    mode = 'all',         // all | never_made | rotation | cut | bulk | school_lunch
    max_carbs,
    min_protein,
    tags,
    liked_by,
    not_made_in_days = 14,
    limit = 10,
  } = params;

  let query = supabase
    .from('recipes')
    .select('id, name, description, tags, calories, protein_g, fat_g, net_carbs_g, times_made, last_made_at, body');

  // Mode presets
  if (mode === 'never_made') {
    query = query.eq('times_made', 0);
  } else if (mode === 'rotation') {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - parseInt(not_made_in_days));
    query = query
      .gt('times_made', 0)
      .or(`last_made_at.is.null,last_made_at.lte.${cutoff.toISOString().split('T')[0]}`);
  } else if (mode === 'cut') {
    query = query.lte('net_carbs_g', 30).gte('protein_g', 35);
  } else if (mode === 'bulk') {
    query = query.gte('calories', 500).gte('protein_g', 40);
  } else if (mode === 'school_lunch') {
    query = query.overlaps('tags', ['school-lunch', 'packs-well', 'kid-friendly']);
  }

  // Additional filters
  if (max_carbs) query = query.lte('net_carbs_g', parseFloat(max_carbs));
  if (min_protein) query = query.gte('protein_g', parseFloat(min_protein));
  if (tags) {
    const tagList = tags.split(',').map(t => t.trim());
    query = query.overlaps('tags', tagList);
  }

  // Liked by filter (jsonb search)
  if (liked_by) {
    query = query.contains('body', {
      comments: [{ author: liked_by, liked: true }]
    });
  }

  // Sort by least recently made to surface stale rotation items
  query = query
    .order('last_made_at', { ascending: true, nullsFirst: true })
    .limit(parseInt(limit));

  const { data, error } = await query;
  if (error) throw error;

  // Build a summary for Claude to work with
  const summary = data.map(r => ({
    id: r.id,
    name: r.name,
    tags: r.tags,
    macros: {
      calories: r.calories,
      protein_g: r.protein_g,
      fat_g: r.fat_g,
      net_carbs_g: r.net_carbs_g,
    },
    times_made: r.times_made,
    last_made_at: r.last_made_at,
    days_since: r.last_made_at
      ? Math.floor((Date.now() - new Date(r.last_made_at)) / 86400000)
      : null,
    recent_comments: (r.body?.comments || []).slice(-3),
  }));

  return ok({
    mode,
    count: summary.length,
    suggestions: summary,
  });
}
