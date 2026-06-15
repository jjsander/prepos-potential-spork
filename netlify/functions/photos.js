import { supabase } from './lib/supabase.js';
import { authenticate, unauthorized, badRequest, ok, serverError } from './lib/auth.js';

export const handler = async (event) => {
  const auth = authenticate(event.headers);
  if (!auth.ok) return unauthorized();

  const method = event.httpMethod;
  const params = event.queryStringParameters || {};

  try {
    // POST /photos — upload a photo blob and attach to recipe
    if (method === 'POST') {
      const body = event.body ? JSON.parse(event.body) : {};
      const { recipe_id, photo_base64, mime_type = 'image/jpeg', caption = '' } = body;

      if (!recipe_id) return badRequest('recipe_id is required');
      if (!photo_base64) return badRequest('photo_base64 is required');

      return await uploadPhoto(recipe_id, photo_base64, mime_type, caption);
    }

    // DELETE /photos — remove a photo from a recipe
    if (method === 'DELETE') {
      const body = event.body ? JSON.parse(event.body) : {};
      const { recipe_id, photo_index } = body;

      if (!recipe_id) return badRequest('recipe_id is required');
      if (photo_index === undefined) return badRequest('photo_index is required');

      return await deletePhoto(recipe_id, photo_index);
    }

    return badRequest('Method not supported');
  } catch (err) {
    return serverError(err);
  }
};

async function uploadPhoto(recipeId, base64Data, mimeType, caption) {
  // Decode base64 to buffer
  const buffer = Buffer.from(base64Data, 'base64');

  // Check size (10MB limit)
  const maxBytes = 10 * 1024 * 1024;
  if (buffer.length > maxBytes) {
    return badRequest(`Photo exceeds 10MB limit (got ${(buffer.length / 1024 / 1024).toFixed(1)}MB)`);
  }

  // Generate a unique filename
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const filename = `${recipeId}/${Date.now()}.${ext}`;

  // Upload to Supabase Storage
  const { error: uploadError } = await supabase.storage
    .from('recipe-photos')
    .upload(filename, buffer, {
      contentType: mimeType,
      upsert: false,
    });

  if (uploadError) throw uploadError;

  // Get public URL
  const { data: urlData } = supabase.storage
    .from('recipe-photos')
    .getPublicUrl(filename);

  const publicUrl = urlData.publicUrl;

  // Attach URL to recipe body
  const { data: current, error: fetchError } = await supabase
    .from('recipes')
    .select('body')
    .eq('id', recipeId)
    .single();

  if (fetchError) throw fetchError;

  const newPhoto = {
    url: publicUrl,
    filename,
    caption,
    date: new Date().toISOString().split('T')[0],
  };

  const updatedPhotos = [...(current.body?.photos || []), newPhoto];

  const { error: updateError } = await supabase
    .from('recipes')
    .update({ body: { ...current.body, photos: updatedPhotos } })
    .eq('id', recipeId);

  if (updateError) throw updateError;

  return ok({
    message: 'Photo uploaded successfully.',
    photo: newPhoto,
  });
}

async function deletePhoto(recipeId, photoIndex) {
  const { data: current, error: fetchError } = await supabase
    .from('recipes')
    .select('body')
    .eq('id', recipeId)
    .single();

  if (fetchError) throw fetchError;

  const photos = current.body?.photos || [];
  if (photoIndex < 0 || photoIndex >= photos.length) {
    return badRequest('photo_index out of range');
  }

  const [removed] = photos.splice(photoIndex, 1);

  // Delete from storage
  if (removed.filename) {
    await supabase.storage.from('recipe-photos').remove([removed.filename]);
  }

  const { error: updateError } = await supabase
    .from('recipes')
    .update({ body: { ...current.body, photos } })
    .eq('id', recipeId);

  if (updateError) throw updateError;

  return ok({ message: 'Photo removed.' });
}
