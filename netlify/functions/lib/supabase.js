import { createClient } from '@supabase/supabase-js';

// Lazy proxy — defers client creation until first use so process.env is available
// (Cloudflare Workers sets process.env per-request before any handler runs)
let _client = null;

export const supabase = new Proxy({}, {
  get(_, prop) {
    if (!_client) {
      _client = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
    }
    return _client[prop];
  },
});
