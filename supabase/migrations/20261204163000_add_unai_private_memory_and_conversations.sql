create table if not exists public.unai_memory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  content text not null check (char_length(content) between 1 and 2000),
  category text not null default 'General' check (category in ('Preference','Justice context','Important detail','General')),
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists unai_memory_user_updated_idx on public.unai_memory(user_id, updated_at desc);
alter table public.unai_memory enable row level security;
revoke all on table public.unai_memory from anon, authenticated;
grant select, insert, update, delete on public.unai_memory to authenticated;
create policy "Users read their own Unai memories" on public.unai_memory for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users add their own Unai memories" on public.unai_memory for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update their own Unai memories" on public.unai_memory for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users delete their own Unai memories" on public.unai_memory for delete to authenticated using ((select auth.uid()) = user_id);

create table if not exists public.unai_conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation' check (char_length(title) <= 120),
  messages jsonb not null default '[]'::jsonb check (jsonb_typeof(messages) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists unai_conversations_user_updated_idx on public.unai_conversations(user_id, updated_at desc);
alter table public.unai_conversations enable row level security;
revoke all on table public.unai_conversations from anon, authenticated;
grant select, insert, update, delete on public.unai_conversations to authenticated;
create policy "Users read their own Unai conversations" on public.unai_conversations for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users create their own Unai conversations" on public.unai_conversations for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users update their own Unai conversations" on public.unai_conversations for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users delete their own Unai conversations" on public.unai_conversations for delete to authenticated using ((select auth.uid()) = user_id);
