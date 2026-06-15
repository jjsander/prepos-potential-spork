-- PrepOS Schema
-- Run this in Supabase SQL Editor

-- ============================================================
-- RECIPES
-- ============================================================
create table if not exists recipes (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  description     text,
  servings        integer not null default 1,

  -- Queryable macros (per serving)
  calories        numeric,
  protein_g       numeric,
  fat_g           numeric,
  net_carbs_g     numeric,
  total_carbs_g   numeric,

  -- Queryable metadata
  tags            text[] default '{}',
  times_made      integer default 0,
  last_made_at    date,
  current_version integer default 1,

  -- Flexible document data
  body            jsonb not null default '{
    "ingredients": [],
    "instructions": [],
    "comments": [],
    "photos": []
  }',

  created_at      timestamptz default now(),
  updated_at      timestamptz default now()
);

-- Index for common queries
create index if not exists recipes_tags_idx on recipes using gin(tags);
create index if not exists recipes_protein_idx on recipes(protein_g);
create index if not exists recipes_net_carbs_idx on recipes(net_carbs_g);
create index if not exists recipes_last_made_idx on recipes(last_made_at);
create index if not exists recipes_name_idx on recipes using gin(to_tsvector('english', name));

-- ============================================================
-- RECIPE VERSIONS
-- ============================================================
create table if not exists recipe_versions (
  id              uuid primary key default gen_random_uuid(),
  recipe_id       uuid not null references recipes(id) on delete cascade,
  version_number  integer not null,
  change_note     text,

  -- Full snapshot of relational fields at save time
  name            text,
  servings        integer,
  calories        numeric,
  protein_g       numeric,
  fat_g           numeric,
  net_carbs_g     numeric,
  total_carbs_g   numeric,
  tags            text[],

  -- Full snapshot of document data at save time
  snapshot        jsonb not null,

  created_at      timestamptz default now()
);

create index if not exists versions_recipe_idx on recipe_versions(recipe_id, version_number);

-- ============================================================
-- AUTO-UPDATE updated_at
-- ============================================================
create or replace function update_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger recipes_updated_at
  before update on recipes
  for each row execute function update_updated_at();

-- ============================================================
-- HELPFUL VIEWS
-- ============================================================

-- Recipes never made
create or replace view never_made as
  select id, name, tags, protein_g, net_carbs_g, calories
  from recipes
  where times_made = 0
  order by created_at desc;

-- Recipes overdue for rotation (made but not in 3+ weeks)
create or replace view rotation_gaps as
  select id, name, tags, protein_g, net_carbs_g, last_made_at,
         now()::date - last_made_at as days_since
  from recipes
  where times_made > 0
    and (last_made_at is null or last_made_at < now() - interval '21 days')
  order by last_made_at asc nulls first;

-- Cut-friendly recipes (Jonathan's cut phase filter)
create or replace view cut_friendly as
  select id, name, tags, protein_g, fat_g, net_carbs_g, calories
  from recipes
  where net_carbs_g <= 30
  order by protein_g desc;
