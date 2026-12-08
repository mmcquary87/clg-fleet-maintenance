-- Unit identity (year / make / model / VIN): hand-corrected values that stick, plus a clean-up.
--
-- Why: alvys-sync-equipment rewrites year/make/model/vin on every run (every 6 hours) straight
-- from Alvys, including blanking anything Alvys doesn't have. So a correction made in CLGOS (or a
-- VIN decode) would be wiped within hours. Fix: units.identity_locked. While it is true, updates
-- that don't go through set_unit_identity() keep the existing year/make/model/vin.

alter table public.units add column if not exists identity_locked boolean not null default false;

comment on column public.units.identity_locked is
  'true = year/make/model/vin were set by hand (Edit details / VIN decode) and Alvys sync must not overwrite them. Unlock via set_unit_identity(..., p_lock => false).';

create or replace function public.units_keep_locked_identity()
returns trigger
language plpgsql
as $$
begin
  if old.identity_locked and coalesce(current_setting('app.unit_identity_edit', true), '') <> '1' then
    new.year := old.year;
    new.make := old.make;
    new.model := old.model;
    new.vin := old.vin;
    new.identity_locked := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_units_keep_locked_identity on public.units;
create trigger trg_units_keep_locked_identity
  before update on public.units
  for each row execute function public.units_keep_locked_identity();

-- The only supported way to edit identity fields from the app.
create or replace function public.set_unit_identity(
  p_unit uuid, p_year integer, p_make text, p_model text, p_vin text, p_lock boolean default true
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'authenticated' then
    raise exception 'Not signed in';
  end if;
  perform set_config('app.unit_identity_edit', '1', true);
  update public.units set
    year = p_year,
    make = nullif(btrim(p_make), ''),
    model = nullif(btrim(p_model), ''),
    vin = nullif(upper(btrim(p_vin)), ''),
    identity_locked = coalesce(p_lock, true)
  where id = p_unit;
end;
$$;

revoke all on function public.set_unit_identity(uuid, integer, text, text, text, boolean) from public, anon;
grant execute on function public.set_unit_identity(uuid, integer, text, text, text, boolean) to authenticated;

-- ---- One-time data fixes (decoded from each unit's VIN with the NHTSA decoder, 2026-12-08) ----
do $$
begin
  perform set_config('app.unit_identity_edit', '1', true);
  -- Volvo VNL tractors: Alvys has year + make but no model
  update public.units set model = 'VNL', identity_locked = true where number in ('0158','0180','9718','9842') and model is null;
  update public.units set model = 'Cascadia', identity_locked = true where number = 'D3429' and model is null;
  -- Hyundai trailers with a VIN but no year/make/model (VIN decodes to Hyundai Translead dry vans)
  update public.units set year = 2017, make = 'Hyundai', model = 'Van', identity_locked = true where number = '33044' and year is null;
  update public.units set year = 2017, make = 'Hyundai', model = 'Van', identity_locked = true where number = '34497' and year is null;
  update public.units set year = 2024, make = 'Hyundai', model = 'Van', identity_locked = true where number = 'A016464' and year is null;
  -- A009515 has a date typed into the Make field in Alvys; its VIN is a Hyundai trailer
  update public.units set make = 'Hyundai', identity_locked = true where number = 'A009515' and make = '02/28/2034';
end $$;

-- ---- One-time make spelling clean-up (alvys-sync-equipment now normalises these on every run) ----
update public.units set make = case
  when lower(btrim(make)) in ('hyundai','hyndai','hyundia','hyundi') then 'Hyundai'
  when lower(btrim(make)) in ('freightliner','frieghtliner') then 'Freightliner'
  when lower(btrim(make)) in ('international','internaitonal','inernational') then 'International'
  when lower(btrim(make)) = 'volvo' then 'Volvo'
  when lower(btrim(make)) = 'kenworth' then 'Kenworth'
  else make end
where make is not null
  and make is distinct from case
    when lower(btrim(make)) in ('hyundai','hyndai','hyundia','hyundi') then 'Hyundai'
    when lower(btrim(make)) in ('freightliner','frieghtliner') then 'Freightliner'
    when lower(btrim(make)) in ('international','internaitonal','inernational') then 'International'
    when lower(btrim(make)) = 'volvo' then 'Volvo'
    when lower(btrim(make)) = 'kenworth' then 'Kenworth'
    else make end;
