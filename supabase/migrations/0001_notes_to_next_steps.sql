-- Notes to Next Steps: accounts and sync.
--
-- The app stays local-first. This schema is a mirror, so the same list can be
-- picked up on a phone and a laptop. Every row belongs to exactly one user and
-- row-level security — not application code — is what enforces that: even with
-- the publishable key, which is public by design and ships in the browser, a
-- signed-in user can only ever read or write their own rows.
--
-- Deletes are soft (deleted_at) because a hard delete on one device cannot be
-- distinguished from "this device has not seen that row yet" on another, and
-- the second reading resurrects deleted rows on every sync.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------- notes

create table if not exists public.notes (
  id           text        not null,
  user_id      uuid        not null references auth.users (id) on delete cascade,
  title        text        not null default '',
  body         text        not null default '',
  project      text,
  note_date    date        not null,
  summary      text        not null default '',
  source       text        not null default 'rules' check (source in ('gemini', 'rules')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  primary key (user_id, id)
);

-- ---------------------------------------------------------------- items

create table if not exists public.items (
  id           text        not null,
  user_id      uuid        not null references auth.users (id) on delete cascade,
  note_id      text        not null,
  task         text        not null,
  owner        text,
  due_date     date,
  due_text     text,
  priority     text        not null default 'medium' check (priority in ('high', 'medium', 'low')),
  status       text        not null default 'open'   check (status in ('open', 'done')),
  project      text,
  evidence     text        not null default '',
  flags        jsonb       not null default '[]'::jsonb,
  repeat       jsonb,
  also_in      jsonb       not null default '[]'::jsonb,
  repeat_of    text,
  created_at   timestamptz not null default now(),
  completed_at timestamptz,
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  primary key (user_id, id),
  -- Items follow their note. Composite so the reference cannot cross users.
  foreign key (user_id, note_id) references public.notes (user_id, id) on delete cascade
);

-- Sync pulls "everything changed since last time", so that is what is indexed.
create index if not exists notes_user_updated_idx on public.notes (user_id, updated_at desc);
create index if not exists items_user_updated_idx on public.items (user_id, updated_at desc);
create index if not exists items_user_note_idx    on public.items (user_id, note_id);

-- ---------------------------------------------------------------- profile

-- Holds the one preference that is not a note: the name used to decide which
-- tasks are "mine".
create table if not exists public.profiles (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  my_name    text        not null default '',
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- updated_at

-- Set server-side so a device with a wrong clock cannot win a conflict it
-- should have lost, and cannot park a row permanently in the future.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists notes_touch_updated_at on public.notes;
create trigger notes_touch_updated_at
  before insert or update on public.notes
  for each row execute function public.touch_updated_at();

drop trigger if exists items_touch_updated_at on public.items;
create trigger items_touch_updated_at
  before insert or update on public.items
  for each row execute function public.touch_updated_at();

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before insert or update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- RLS

alter table public.notes    enable row level security;
alter table public.items    enable row level security;
alter table public.profiles enable row level security;

-- Force RLS so even a table owner connection is subject to it.
alter table public.notes    force row level security;
alter table public.items    force row level security;
alter table public.profiles force row level security;

-- One policy per operation rather than `for all`, so the insert path has its
-- own with-check and a client cannot insert a row owned by somebody else.
drop policy if exists notes_select on public.notes;
create policy notes_select on public.notes for select using ((select auth.uid()) = user_id);
drop policy if exists notes_insert on public.notes;
create policy notes_insert on public.notes for insert with check ((select auth.uid()) = user_id);
drop policy if exists notes_update on public.notes;
create policy notes_update on public.notes for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists notes_delete on public.notes;
create policy notes_delete on public.notes for delete using ((select auth.uid()) = user_id);

drop policy if exists items_select on public.items;
create policy items_select on public.items for select using ((select auth.uid()) = user_id);
drop policy if exists items_insert on public.items;
create policy items_insert on public.items for insert with check ((select auth.uid()) = user_id);
drop policy if exists items_update on public.items;
create policy items_update on public.items for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists items_delete on public.items;
create policy items_delete on public.items for delete using ((select auth.uid()) = user_id);

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select using ((select auth.uid()) = user_id);
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert with check ((select auth.uid()) = user_id);
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
