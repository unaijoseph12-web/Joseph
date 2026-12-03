create or replace function public.get_edge_secret(secret_name text)
returns text
language plpgsql
security definer
set search_path = public
as $function$
declare
  secret_value text;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Not authorized';
  end if;

  select decrypted_secret
    into secret_value
    from vault.decrypted_secrets
    where name = secret_name
    limit 1;

  return secret_value;
end;
$function$;

revoke all on function public.get_edge_secret(text) from public, anon, authenticated;
grant execute on function public.get_edge_secret(text) to service_role;
