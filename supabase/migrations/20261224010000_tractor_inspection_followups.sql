-- Assigned tractor inspection (assignment / return) -> automatic follow-up when the form is filed.
--
-- The form (Mechanic -> Tractor inspection, and now Units -> a unit -> Start inspection) already raises a work order for every
-- item marked No / Needs attention. This adds what the paper form never did on its own:
--   * The truck remembers its kill switch location, Prepass # and Love's RFID # (new columns on units).
--   * Standing problems become maintenance notes on the unit (Units list + unit panel), one open note per problem, and the
--     next inspection that finds it fixed closes the note again:
--       insp:kill_switch  -- "Needs kill switch" (the 3313 case)
--       insp:fire_ext     -- fire extinguisher missing or not secured
--       insp:binder       -- binder documents missing
--   * A RETURN inspection is compared with the last filed ASSIGNMENT inspection of the same truck: anything that was OK
--     when the driver took the truck and is not OK now gets its own note naming the driver (check for a chargeback).
--   * Free-text cab / exterior / damage notes are copied onto the unit as a note.
-- Notes are written as OS notes (source 'os') by the person who filed the inspection. Nothing is sent to anyone.

alter table public.units add column if not exists kill_switch_location text;
alter table public.units add column if not exists prepass_number text;
alter table public.units add column if not exists loves_rfid_number text;

alter table public.unit_notes add column if not exists auto_key text;
alter table public.unit_notes add column if not exists tractor_inspection_id uuid references public.tractor_inspections(id) on delete set null;
create unique index if not exists unit_notes_open_auto_key_uidx on public.unit_notes (unit_id, auto_key) where resolved_at is null and auto_key is not null;

-- Open (or refresh) / resolve one automatic note. p_state: true = problem present, false = fixed, null = not checked (leave as is).
create or replace function public.unit_auto_note(p_unit uuid, p_key text, p_state boolean, p_body text, p_author text, p_insp uuid)
returns text language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_state is null then return 'skipped'; end if;
  select id into v_id from unit_notes where unit_id = p_unit and auto_key = p_key and resolved_at is null;
  if p_state then
    if v_id is null then
      insert into unit_notes (unit_id, source, body, author, noted_at, created_by, auto_key, tractor_inspection_id)
      values (p_unit, 'os', p_body, p_author, now(), auth.uid(), p_key, p_insp);
      return 'opened';
    end if;
    update unit_notes set body = p_body, author = p_author, noted_at = now(), tractor_inspection_id = p_insp where id = v_id;
    return 'refreshed';
  end if;
  if v_id is not null then
    update unit_notes set resolved_at = now(), resolved_by = p_author where id = v_id;
    return 'resolved';
  end if;
  return 'none';
end $$;
revoke all on function public.unit_auto_note(uuid, text, boolean, text, text, uuid) from public, anon, authenticated;

create or replace function public.tractor_inspection_followups(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  i tractor_inspections%rowtype;
  j jsonb;
  prev jsonb;
  prev_date date;
  v_author text;
  v_when text;
  docs text;
  lost text;
  txt text;
  out jsonb := '{}'::jsonb;
  items constant text[][] := array[
    ['prepass_transponder','Prepass transponder'], ['current_ifta_decal','IFTA decal'], ['loves_rfid','Love''s RFID'],
    ['eld_dashcam_cables','ELD / dash cam / cables'], ['warning_triangles','Warning triangles'], ['kingpin_lock_key','King pin lock and key'],
    ['circle_lock_key','Circle lock and key'], ['cell_tablet_mount','Cell / tablet mount'], ['inverter','Inverter'],
    ['refrigerator','Refrigerator'], ['apu','APU'], ['kill_switch','Kill switch'], ['fifth_wheel_plate','Fifth wheel plate'],
    ['airlines','Airlines'], ['tires_lugs_hubs','Tires / lugs / hubs'], ['all_lights_work','Lights'], ['reflective_ls','Reflective L''s'],
    ['fire_ext_present','Fire extinguisher'], ['fire_ext_secured','Fire extinguisher secured'],
    ['registration_doc','Registration'], ['insurance_doc','Insurance'], ['annual_inspection_doc','Annual inspection'],
    ['ifta_license_doc','IFTA license'], ['blank_logs_doc','Blank logs'], ['eld_driver_guide_doc','ELD driver guide'],
    ['eld_dot_card_doc','ELD DOT card'], ['eld_malfunction_instructions_doc','ELD malfunction instructions'], ['lease_agreement_doc','Lease agreement']];
  k int;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'service_role') then raise exception 'Not signed in'; end if;
  select * into i from tractor_inspections where id = p_id;
  if not found then raise exception 'Inspection not found'; end if;
  if i.status <> 'filed' then return jsonb_build_object('skipped', 'not filed'); end if;
  j := to_jsonb(i);
  v_author := coalesce((select nullif(btrim(full_name), '') from profiles where id = auth.uid()), i.filed_by, 'Inspection');
  v_when := initcap(i.inspection_type) || ' inspection ' || to_char(i.inspected_at, 'Mon DD') || coalesce(' (' || nullif(btrim(i.driver_name), '') || ')', '');

  -- The truck remembers its kill switch location and toll/fuel tags.
  update units set
    kill_switch_location = coalesce(case when i.kill_switch is not false then nullif(btrim(i.kill_switch_location), '') end, kill_switch_location),
    prepass_number = coalesce(nullif(btrim(i.prepass_transponder_number), ''), prepass_number),
    loves_rfid_number = coalesce(nullif(btrim(i.loves_rfid_number), ''), loves_rfid_number)
  where id = i.unit_id;

  out := out || jsonb_build_object('kill_switch', unit_auto_note(i.unit_id, 'insp:kill_switch',
    case when i.kill_switch is null then null else not i.kill_switch end,
    'Needs kill switch -- ' || v_when, v_author, i.id));

  out := out || jsonb_build_object('fire_ext', unit_auto_note(i.unit_id, 'insp:fire_ext',
    case when i.fire_ext_present is null and i.fire_ext_secured is null then null
         else (i.fire_ext_present is false or i.fire_ext_secured is false) end,
    case when i.fire_ext_present is false then 'Fire extinguisher missing' else 'Fire extinguisher not secured' end || ' -- ' || v_when, v_author, i.id));

  docs := null;
  for k in 20 .. array_length(items, 1) loop
    if (j ->> items[k][1]) = 'false' then docs := coalesce(docs || ', ', '') || items[k][2]; end if;
  end loop;
  out := out || jsonb_build_object('binder', unit_auto_note(i.unit_id, 'insp:binder',
    case when docs is not null then true
         when exists (select 1 from generate_subscripts(items, 1) s where s >= 20 and (j ->> items[s][1]) is not null) then false end,
    'Binder missing: ' || coalesce(docs, '') || ' -- ' || v_when, v_author, i.id));

  -- Return vs the last assignment inspection of this truck: what went from OK to not OK while the driver had it.
  if i.inspection_type = 'return' then
    select to_jsonb(t), t.inspected_at into prev, prev_date from tractor_inspections t
     where t.unit_id = i.unit_id and t.status = 'filed' and t.inspection_type = 'assignment' and t.id <> i.id
       and t.inspected_at <= i.inspected_at
     order by t.inspected_at desc, t.filed_at desc nulls last limit 1;
    if prev is not null then
      lost := null;
      for k in 1 .. array_length(items, 1) loop
        if (prev ->> items[k][1]) = 'true' and (j ->> items[k][1]) = 'false' then lost := coalesce(lost || ', ', '') || items[k][2]; end if;
      end loop;
      if lost is not null then
        insert into unit_notes (unit_id, source, body, author, noted_at, created_by, auto_key, tractor_inspection_id)
        values (i.unit_id, 'os', 'Returned missing or not OK (was OK at assignment ' || to_char(prev_date, 'Mon DD') || '): ' || lost
                || ' -- ' || v_when || '. Check for a chargeback.', v_author, now(), auth.uid(), 'insp:return:' || i.id, i.id)
        on conflict do nothing;
        out := out || jsonb_build_object('returned_not_ok', lost);
      end if;
    else
      out := out || jsonb_build_object('returned_not_ok', 'no assignment inspection on file to compare');
    end if;
  end if;

  -- Free-text findings go on the unit too.
  txt := concat_ws(' · ',
    'Cab: ' || nullif(btrim(i.cab_notes), ''),
    'Exterior: ' || nullif(btrim(i.exterior_notes), ''),
    'Damage: ' || nullif(btrim(i.damage_defects_notes), ''));
  if txt <> '' then
    insert into unit_notes (unit_id, source, body, author, noted_at, created_by, auto_key, tractor_inspection_id)
    values (i.unit_id, 'os', txt || ' -- ' || v_when, v_author, now(), auth.uid(), 'insp:text:' || i.id, i.id)
    on conflict do nothing;
    out := out || jsonb_build_object('text_note', true);
  end if;
  return out;
end $$;
revoke all on function public.tractor_inspection_followups(uuid) from public, anon;
grant execute on function public.tractor_inspection_followups(uuid) to authenticated, service_role;
