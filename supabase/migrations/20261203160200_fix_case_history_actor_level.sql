CREATE OR REPLACE FUNCTION private.record_case_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_actor uuid;
  v_level text := 'system';
BEGIN
  v_actor := auth.uid();
  IF TG_OP = 'INSERT' THEN
    IF v_actor IS NOT NULL THEN v_level := 'citizen'; END IF;
    INSERT INTO public.case_status_history(case_id,status,note,actor_user_id,actor_level)
    VALUES (NEW.id,NEW.status,NULL,v_actor,v_level);
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.status_note IS DISTINCT FROM OLD.status_note THEN
    IF v_actor IS NOT NULL THEN
      IF private.is_admin() THEN
        v_level := 'national';
      ELSE
        SELECT a.assigned_level INTO v_level
        FROM public.case_staff_assignments a
        JOIN public.cases c ON c.id=a.case_id
        WHERE a.case_id=NEW.id AND a.staff_user_id=v_actor AND a.active=true
          AND (a.assigned_level='national'
            OR (a.assigned_level='province' AND a.province=c.province)
            OR (a.assigned_level='district' AND a.province=c.province AND a.district=c.district)
            OR (a.assigned_level='sector' AND a.province=c.province AND a.district=c.district AND a.sector=c.sector))
        ORDER BY CASE a.assigned_level WHEN 'sector' THEN 1 WHEN 'district' THEN 2 WHEN 'province' THEN 3 WHEN 'national' THEN 4 ELSE 0 END DESC
        LIMIT 1;
        v_level := COALESCE(v_level,'system');
      END IF;
    END IF;
    INSERT INTO public.case_status_history(case_id,status,note,actor_user_id,actor_level)
    VALUES (NEW.id,NEW.status,NULLIF(btrim(NEW.status_note),''),v_actor,v_level);
  END IF;
  RETURN NEW;
END;
$function$;
