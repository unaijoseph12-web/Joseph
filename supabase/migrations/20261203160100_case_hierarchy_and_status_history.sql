ALTER TABLE public.cases ADD COLUMN IF NOT EXISTS status_note text;
ALTER TABLE public.cases ADD CONSTRAINT cases_status_note_length_check CHECK (status_note IS NULL OR char_length(status_note) <= 1500);

CREATE TABLE IF NOT EXISTS public.case_staff_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
 staff_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
 assigned_level text NOT NULL CHECK (assigned_level IN ('sector','district','province','national')),
 province text, district text, sector text,
 assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 ended_at timestamptz,
 CONSTRAINT case_staff_assignment_scope_check CHECK (
  (assigned_level='national' AND province IS NULL AND district IS NULL AND sector IS NULL)
  OR (assigned_level='province' AND province IS NOT NULL AND district IS NULL AND sector IS NULL)
  OR (assigned_level='district' AND province IS NOT NULL AND district IS NOT NULL AND sector IS NULL)
  OR (assigned_level='sector' AND province IS NOT NULL AND district IS NOT NULL AND sector IS NOT NULL)
 )
);
CREATE UNIQUE INDEX IF NOT EXISTS case_staff_one_active_assignment_idx ON public.case_staff_assignments(case_id,staff_user_id,assigned_level) WHERE active=true;
CREATE INDEX IF NOT EXISTS case_staff_assignments_staff_active_idx ON public.case_staff_assignments(staff_user_id,active);
CREATE INDEX IF NOT EXISTS case_staff_assignments_case_active_idx ON public.case_staff_assignments(case_id,active);

CREATE TABLE IF NOT EXISTS public.case_status_history (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
 status text NOT NULL,
 note text,
 actor_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
 actor_level text NOT NULL DEFAULT 'system' CHECK (actor_level IN ('citizen','sector','district','province','national','system')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS case_status_history_case_created_idx ON public.case_status_history(case_id,created_at DESC);

ALTER TABLE public.case_staff_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_status_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.case_staff_assignments FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.case_staff_assignments TO authenticated;
REVOKE ALL ON public.case_status_history FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.case_status_history TO authenticated;
GRANT SELECT,UPDATE ON public.cases TO authenticated;
REVOKE TRUNCATE,REFERENCES,TRIGGER ON public.cases FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.can_manage_case(p_case_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
 SELECT private.is_admin() OR EXISTS (
  SELECT 1 FROM public.case_staff_assignments a
  JOIN public.cases c ON c.id=a.case_id
  JOIN public.profiles p ON p.id=a.staff_user_id
  WHERE a.case_id=p_case_id AND a.staff_user_id=auth.uid() AND a.active=true
   AND p.role::text='staff'
   AND (a.assigned_level='national'
    OR (a.assigned_level='province' AND a.province=c.province)
    OR (a.assigned_level='district' AND a.province=c.province AND a.district=c.district)
    OR (a.assigned_level='sector' AND a.province=c.province AND a.district=c.district AND a.sector=c.sector))
 );
$function$;
REVOKE ALL ON FUNCTION private.can_manage_case(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.can_manage_case(uuid) TO authenticated;

DROP POLICY IF EXISTS "Assigned staff can view assigned cases" ON public.cases;
CREATE POLICY "Assigned staff can view assigned cases" ON public.cases FOR SELECT TO authenticated USING (private.can_manage_case(id));
DROP POLICY IF EXISTS "Assigned staff can update assigned cases" ON public.cases;
CREATE POLICY "Assigned staff can update assigned cases" ON public.cases FOR UPDATE TO authenticated USING (private.can_manage_case(id)) WITH CHECK (private.can_manage_case(id));

DROP POLICY IF EXISTS "Admins manage case staff assignments" ON public.case_staff_assignments;
CREATE POLICY "Admins manage case staff assignments" ON public.case_staff_assignments FOR ALL TO authenticated USING (private.is_admin()) WITH CHECK (private.is_admin());
DROP POLICY IF EXISTS "Staff can view their own assignments" ON public.case_staff_assignments;
CREATE POLICY "Staff can view their own assignments" ON public.case_staff_assignments FOR SELECT TO authenticated USING (staff_user_id=(SELECT auth.uid()));

DROP POLICY IF EXISTS "Citizens and assigned staff can view case history" ON public.case_status_history;
CREATE POLICY "Citizens and assigned staff can view case history" ON public.case_status_history FOR SELECT TO authenticated USING (
 private.is_admin() OR private.can_manage_case(case_id)
 OR EXISTS (SELECT 1 FROM public.cases c WHERE c.id=case_status_history.case_id AND c.user_id=(SELECT auth.uid()))
);

CREATE OR REPLACE FUNCTION private.guard_staff_case_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
BEGIN
 IF auth.uid() IS NOT NULL AND NOT private.is_admin() THEN
  IF NOT private.can_manage_case(OLD.id) THEN RAISE EXCEPTION 'You are not assigned to manage this case.'; END IF;
  IF (to_jsonb(NEW)-ARRAY['status','status_note','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','status_note','updated_at']) THEN
   RAISE EXCEPTION 'Assigned staff may only update the case status and its update note.';
  END IF;
 END IF;
 NEW.updated_at:=now();
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION private.guard_staff_case_update() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.record_case_status_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $function$
DECLARE v_actor uuid; v_level text:='system';
BEGIN
 v_actor:=auth.uid();
 IF TG_OP='INSERT' THEN
  IF v_actor IS NOT NULL THEN v_level:='citizen'; END IF;
  INSERT INTO public.case_status_history(case_id,status,note,actor_user_id,actor_level) VALUES(NEW.id,NEW.status,NULL,v_actor,v_level);
  RETURN NEW;
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status OR NEW.status_note IS DISTINCT FROM OLD.status_note THEN
  IF v_actor IS NOT NULL THEN
   IF private.is_admin() THEN v_level:='national';
   ELSE
    SELECT a.assigned_level INTO v_level FROM public.case_staff_assignments a
    WHERE a.case_id=NEW.id AND a.staff_user_id=v_actor AND a.active=true
    ORDER BY CASE a.assigned_level WHEN 'sector' THEN 1 WHEN 'district' THEN 2 WHEN 'province' THEN 3 WHEN 'national' THEN 4 ELSE 0 END DESC LIMIT 1;
    v_level:=COALESCE(v_level,'system');
   END IF;
  END IF;
  INSERT INTO public.case_status_history(case_id,status,note,actor_user_id,actor_level) VALUES(NEW.id,NEW.status,NULLIF(btrim(NEW.status_note),''),v_actor,v_level);
 END IF;
 RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION private.record_case_status_history() FROM PUBLIC,anon,authenticated;

DROP TRIGGER IF EXISTS guard_staff_case_update ON public.cases;
CREATE TRIGGER guard_staff_case_update BEFORE UPDATE ON public.cases FOR EACH ROW EXECUTE FUNCTION private.guard_staff_case_update();
DROP TRIGGER IF EXISTS record_case_status_history ON public.cases;
CREATE TRIGGER record_case_status_history AFTER INSERT OR UPDATE OF status,status_note ON public.cases FOR EACH ROW EXECUTE FUNCTION private.record_case_status_history();

INSERT INTO public.case_status_history(case_id,status,note,actor_user_id,actor_level,created_at)
SELECT c.id,c.status,NULL,NULL,'system',c.submitted_at FROM public.cases c
WHERE NOT EXISTS(SELECT 1 FROM public.case_status_history h WHERE h.case_id=c.id);
