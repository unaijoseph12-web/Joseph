-- Restrict trigger-only SECURITY DEFINER functions from direct API/RPC execution.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.notify_application_status_change() from public, anon, authenticated;
revoke all on function public.notify_case_status_change() from public, anon, authenticated;
revoke all on function public.prevent_profile_role_escalation() from public, anon, authenticated;

-- is_admin() is used by authenticated RLS policies.
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Public case tracking is intentional; the function exposes only a limited status summary.
revoke all on function public.get_case_by_reference(text) from public;
grant execute on function public.get_case_by_reference(text) to anon, authenticated;

alter function public.set_updated_at() set search_path = public;
