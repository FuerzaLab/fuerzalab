-- =====================================================================
-- part4z: alertas de entrenamiento para el entrenador
--   training_stagnation(): ejercicios en los que un alumno lleva ~3 semanas
--   sin mejorar su fuerza estimada (1RM estimado con reps + RIR de cada
--   serie), comparando las últimas 3 semanas con las 3 anteriores.
--   SECURITY INVOKER: cada entrenador ve solo lo que ya puede ver (RLS).
-- Correr después de part4y.
-- =====================================================================
create or replace function public.training_stagnation()
returns table (client_id uuid, exercise_id uuid, exercise_name text,
               recent_best numeric, previous_best numeric,
               recent_sessions int, previous_sessions int, last_done timestamptz)
language sql stable security invoker set search_path = public as $$
  with per_session as (
    select s.client_id, s.exercise_id, s.workout_log_id,
           max(s.load_kg * (1 + (s.reps + coalesce(s.rir, 10 - s.rpe, 0)) / 30.0)) as e1rm,
           max(s.performed_at) as done_at
      from public.workout_set_logs s
     where s.completed and s.load_kg > 0 and s.reps > 0
       and s.performed_at > now() - interval '42 days'
     group by 1, 2, 3
  ), agg as (
    select p.client_id, p.exercise_id,
           max(p.e1rm) filter (where p.done_at >  now() - interval '21 days') as recent_best,
           max(p.e1rm) filter (where p.done_at <= now() - interval '21 days') as previous_best,
           count(*)    filter (where p.done_at >  now() - interval '21 days')::int as recent_sessions,
           count(*)    filter (where p.done_at <= now() - interval '21 days')::int as previous_sessions,
           max(p.done_at) as last_done
      from per_session p
     group by 1, 2
  )
  select a.client_id, a.exercise_id, e.name, round(a.recent_best, 1), round(a.previous_best, 1),
         a.recent_sessions, a.previous_sessions, a.last_done
    from agg a
    join public.exercises e on e.id = a.exercise_id
   where a.recent_sessions >= 2 and a.previous_sessions >= 2
     and a.last_done > now() - interval '10 days'      -- lo sigue haciendo
     and a.recent_best <= a.previous_best              -- no mejoró
$$;
grant execute on function public.training_stagnation() to authenticated;
