-- =====================================================================
-- part4x: corregir o borrar una rutina ya terminada
--   1. workout_logs.first_completed_at: cuándo se terminó por PRIMERA vez
--      (la ventana de 24 h del alumno se cuenta desde ahí, aunque la reabra).
--   2. reopen_workout(log): vuelve una rutina terminada a "en curso" para
--      completar o corregir series. Alumno: hasta 24 h después de terminarla.
--      Entrenador (y staff con permiso de escritura en registros): siempre.
--   3. delete_workout_record(log): el entrenador borra el registro entero
--      (series, RPE, comentarios). La rutina queda PENDIENTE otra vez y los
--      récords / métricas se recalculan solos.
-- Correr después de part4w.
-- =====================================================================

-- 1. Primera vez que se terminó ------------------------------------------
alter table public.workout_logs add column if not exists first_completed_at timestamptz;
update public.workout_logs set first_completed_at = completed_at
 where status = 'completed' and first_completed_at is null and completed_at is not null;

create or replace function public.track_first_completed() returns trigger
language plpgsql as $$
begin
  if new.status = 'completed' and new.first_completed_at is null then
    new.first_completed_at := coalesce(new.completed_at, now());
  end if;
  return new;
end $$;

-- Nombre con "z_" para correr DESPUÉS del control de columnas del alumno.
drop trigger if exists z_track_first_completed on public.workout_logs;
create trigger z_track_first_completed before insert or update on public.workout_logs
  for each row execute function public.track_first_completed();

-- El alumno edita series mientras la rutina no esté terminada, o dentro de
-- las 24 h desde la PRIMERA vez que la terminó.
create or replace function public.log_editable(p_log uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.workout_logs l
                 where l.id = p_log and l.client_id = public.my_client_id()
                   and (l.status <> 'completed'
                        or coalesce(l.first_completed_at, l.completed_at) > now() - interval '24 hours'))
$$;

-- ¿Puede el usuario actual administrar este registro como entrenador? ----
create or replace function public.can_manage_workout_log(p_log uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select coalesce(public.is_super_admin(), false)
        or public.is_trainer_scope(l.organization_id, l.trainer_id)
        or (l.organization_id = public.auth_org() and public.staff_can(l.trainer_id, 'logs', 'write'))
      from public.workout_logs l where l.id = p_log), false)
$$;
grant execute on function public.can_manage_workout_log(uuid) to authenticated;

-- 2. Reabrir --------------------------------------------------------------
create or replace function public.reopen_workout(p_log uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  l public.workout_logs%rowtype;
begin
  select * into l from public.workout_logs where id = p_log;
  if not found then
    raise exception 'No encontramos ese entrenamiento.' using errcode = 'P0002';
  end if;
  if l.status not in ('completed', 'skipped') then
    return;  -- ya está abierta
  end if;

  if not public.can_manage_workout_log(p_log) then
    if not (l.client_id = public.my_client_id()
            and l.status = 'completed'
            and coalesce(l.first_completed_at, l.completed_at) > now() - interval '24 hours') then
      raise exception 'Pasaron más de 24 horas desde que terminaste esta rutina: pídele a tu entrenador que la corrija.'
        using errcode = '42501';
    end if;
  end if;

  perform set_config('app.internal', '1', true);
  update public.workout_logs
     set status = 'in_progress', completed_at = null, updated_at = now()
   where id = p_log;
end $$;
grant execute on function public.reopen_workout(uuid) to authenticated;

-- 3. Borrar el registro ---------------------------------------------------
create or replace function public.delete_workout_record(p_log uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid;
begin
  select session_id into v_session from public.workout_logs where id = p_log;
  if v_session is null then
    raise exception 'No encontramos ese entrenamiento.' using errcode = 'P0002';
  end if;
  if not public.can_manage_workout_log(p_log) then
    raise exception 'Solo el entrenador puede borrar un entrenamiento registrado.' using errcode = '42501';
  end if;

  perform set_config('app.internal', '1', true);
  delete from public.workout_set_logs where workout_log_id = p_log;
  delete from public.workout_logs where id = p_log;          -- arrastra workout_exercise_logs
  perform public.refresh_log_metrics(p_log);                 -- borra sus métricas de progreso
  update public.sessions set status = 'planned'
   where id = v_session and status is distinct from 'planned';
end $$;
grant execute on function public.delete_workout_record(uuid) to authenticated;
