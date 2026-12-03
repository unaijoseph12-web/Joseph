-- Move the admin predicate into a non-exposed schema and use it from RLS.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$function$;

revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

do $block$
declare
  p record;
  statement text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (
        coalesce(qual, '') like '%auth.uid()%'
        or coalesce(with_check, '') like '%auth.uid()%'
        or coalesce(qual, '') like '%is_admin()%'
        or coalesce(with_check, '') like '%is_admin()%'
      )
  loop
    statement := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if p.qual is not null then
      statement := statement || ' using (' ||
        replace(replace(p.qual, 'auth.uid()', '(select auth.uid())'), 'is_admin()', 'private.is_admin()') || ')';
    end if;
    if p.with_check is not null then
      statement := statement || ' with check (' ||
        replace(replace(p.with_check, 'auth.uid()', '(select auth.uid())'), 'is_admin()', 'private.is_admin()') || ')';
    end if;
    execute statement;
  end loop;
end
$block$;

drop policy if exists "Admins update profiles" on public.profiles;
alter policy "Users can update own profile" on public.profiles
  using ((id = (select auth.uid())) or private.is_admin())
  with check ((id = (select auth.uid())) or private.is_admin());

create or replace function public.prevent_profile_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if auth.uid() = old.id and not private.is_admin() and new.role is distinct from old.role then
    raise exception 'Only an administrator can change account roles.';
  end if;
  return new;
end;
$function$;

revoke all on function public.is_admin() from public, anon, authenticated;
