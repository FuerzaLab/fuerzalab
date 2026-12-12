-- =====================================================================
-- part4y: aviso claro al alumno dado de baja
--   my_client_access(): el alumno (aunque esté dado de baja, cuando ya no
--   puede leer su propia ficha) sabe su estado y a quién escribirle.
--   Solo devuelve datos de su propia ficha y nombre/teléfono de su entrenador.
-- Correr después de part4x.
-- =====================================================================
create or replace function public.my_client_access()
returns table (status text, trainer_name text, trainer_phone text)
language sql stable security definer set search_path = public as $$
  select c.status, t.full_name, coalesce(nullif(t.phone, ''), nullif(o.contact_phone, ''))
    from public.clients c
    join public.profiles t on t.id = c.trainer_id
    left join public.organizations o on o.id = c.organization_id
   where c.profile_id = auth.uid()
   limit 1
$$;
grant execute on function public.my_client_access() to authenticated;
