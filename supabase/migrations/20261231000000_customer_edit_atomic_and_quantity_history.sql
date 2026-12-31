begin;

create table public.customer_quantity_history (
  quantity_history_id bigint generated always as identity primary key,
  customer_id uuid not null
    references public.customers(customer_id) on delete cascade,
  garment_type text not null
    check (garment_type in ('SHIRT', 'PANT')),
  quantity integer not null
    check (quantity > 0),
  created_at timestamptz not null default now()
);

create index customer_quantity_history_customer_type_idx
  on public.customer_quantity_history (
    customer_id,
    garment_type,
    quantity_history_id
  );

alter table public.customer_quantity_history enable row level security;
revoke all on table public.customer_quantity_history from public, anon, authenticated;
grant select, insert on table public.customer_quantity_history to authenticated;

create policy "authorized owner reads customer quantity history"
on public.customer_quantity_history
for select
to authenticated
using (
  exists (
    select 1
    from public.app_owner
    where app_owner.owner_user_id = auth.uid()
  )
);

create policy "authorized owner appends customer quantity history"
on public.customer_quantity_history
for insert
to authenticated
with check (
  exists (
    select 1
    from public.app_owner
    where app_owner.owner_user_id = auth.uid()
  )
);

create or replace function public.edit_customer_atomic(
  p_customer_id uuid,
  p_customer_name text,
  p_phone_number text,
  p_shirt_profile jsonb,
  p_pant_profile jsonb,
  p_shirt_quantity integer,
  p_pant_quantity integer
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_profile_entry jsonb;
  v_profile jsonb;
  v_garment_type text;
  v_measurement_number integer;
  v_measurement_text text;
  v_measurement_value numeric;
  v_inner_pocket text;
  v_design_type text;
  v_sleeve_type text;
  v_pocket_position text;
  v_garment_id uuid;
  v_previous_quantity integer;
begin
  if p_customer_id is null then
    raise exception 'A valid customer is required.';
  end if;
  if nullif(btrim(coalesce(p_customer_name, '')), '') is null then
    raise exception 'Customer name is required.';
  end if;
  if jsonb_typeof(p_shirt_profile) is distinct from 'object'
     or jsonb_typeof(p_pant_profile) is distinct from 'object' then
    raise exception 'Both shirt and pant measurement profiles are required.';
  end if;

  select c.customer_id
  into v_customer_id
  from public.customers c
  where c.customer_id = p_customer_id
  for update;
  if not found then
    raise exception 'Customer was not found or is not accessible.';
  end if;

  update public.customers
  set customer_name = btrim(p_customer_name),
      phone_number = nullif(btrim(coalesce(p_phone_number, '')), ''),
      updated_at = now()
  where customer_id = p_customer_id;

  for v_profile_entry in
    select value
    from jsonb_array_elements(jsonb_build_array(
      jsonb_build_object('garment_type', 'SHIRT', 'profile', p_shirt_profile),
      jsonb_build_object('garment_type', 'PANT', 'profile', p_pant_profile)
    ))
  loop
    v_garment_type := v_profile_entry->>'garment_type';
    v_profile := v_profile_entry->'profile';

    for v_measurement_number in 1..6
    loop
      v_measurement_text := nullif(
        btrim(v_profile->>('measurement_' || v_measurement_number)),
        ''
      );
      if v_measurement_text is not null then
        begin
          v_measurement_value := v_measurement_text::numeric;
        exception
          when invalid_text_representation then
            raise exception 'Measurement % for % must be numeric.',
              v_measurement_number, v_garment_type;
        end;
        if v_measurement_value < 0
           or abs(v_measurement_value * 4 - round(v_measurement_value * 4)) > 0.0000001 then
          raise exception 'Measurement % for % must be a non-negative quarter-inch value.',
            v_measurement_number, v_garment_type;
        end if;
      end if;
    end loop;

    v_inner_pocket := lower(btrim(coalesce(v_profile->>'inner_pocket', '')));
    if v_inner_pocket <> '' and v_inner_pocket not in ('true', 'false') then
      raise exception 'Inner Pocket for % must be YES or NO.', v_garment_type;
    end if;

    v_design_type := upper(btrim(coalesce(v_profile->>'design_type', '')));
    v_sleeve_type := upper(btrim(coalesce(v_profile->>'sleeve_type', '')));
    v_pocket_position := upper(btrim(coalesce(v_profile->>'pocket_position', '')));
    if v_garment_type = 'SHIRT'
       and (v_design_type not in ('', 'CROSS', 'PLAIN')
         or v_sleeve_type not in ('', 'HALF', 'FULL')
         or v_pocket_position <> '') then
      raise exception 'Shirt options must use the supported design and sleeve values.';
    end if;
    if v_garment_type = 'PANT'
       and (v_pocket_position not in ('', 'FRONT', 'SIDE')
         or v_design_type <> ''
         or v_sleeve_type <> '') then
      raise exception 'Pant options must use the supported pocket position value.';
    end if;

    insert into public.customer_measurement_profiles (
      customer_id,
      garment_type,
      measurement_1,
      measurement_2,
      measurement_3,
      measurement_4,
      measurement_5,
      measurement_6,
      design_type,
      inner_pocket,
      sleeve_type,
      pocket_position,
      updated_at
    )
    values (
      p_customer_id,
      v_garment_type,
      nullif(btrim(v_profile->>'measurement_1'), '')::numeric,
      nullif(btrim(v_profile->>'measurement_2'), '')::numeric,
      nullif(btrim(v_profile->>'measurement_3'), '')::numeric,
      nullif(btrim(v_profile->>'measurement_4'), '')::numeric,
      nullif(btrim(v_profile->>'measurement_5'), '')::numeric,
      nullif(btrim(v_profile->>'measurement_6'), '')::numeric,
      nullif(v_design_type, ''),
      case when v_inner_pocket = '' then null else v_inner_pocket::boolean end,
      nullif(v_sleeve_type, ''),
      nullif(v_pocket_position, ''),
      now()
    )
    on conflict (customer_id, garment_type)
    do update set
      measurement_1 = excluded.measurement_1,
      measurement_2 = excluded.measurement_2,
      measurement_3 = excluded.measurement_3,
      measurement_4 = excluded.measurement_4,
      measurement_5 = excluded.measurement_5,
      measurement_6 = excluded.measurement_6,
      design_type = excluded.design_type,
      inner_pocket = excluded.inner_pocket,
      sleeve_type = excluded.sleeve_type,
      pocket_position = excluded.pocket_position,
      updated_at = now();
  end loop;

  if p_shirt_quantity is not null then
    if p_shirt_quantity <= 0 then
      raise exception 'Shirt quantity must be a positive whole number.';
    end if;
    select og.garment_id, og.quantity
    into v_garment_id, v_previous_quantity
    from public.orders o
    join public.order_garments og on og.order_id = o.order_id
    where o.customer_id = p_customer_id
      and og.garment_type = 'SHIRT'
    order by o.created_at desc nulls last, o.order_id desc, og.garment_id desc
    limit 1
    for update of og;
    if not found then
      raise exception 'No shirt order exists to update.';
    end if;
    insert into public.customer_quantity_history (customer_id, garment_type, quantity)
    values (p_customer_id, 'SHIRT', v_previous_quantity);
    update public.order_garments
    set quantity = p_shirt_quantity
    where garment_id = v_garment_id;
  end if;

  if p_pant_quantity is not null then
    if p_pant_quantity <= 0 then
      raise exception 'Pant quantity must be a positive whole number.';
    end if;
    select og.garment_id, og.quantity
    into v_garment_id, v_previous_quantity
    from public.orders o
    join public.order_garments og on og.order_id = o.order_id
    where o.customer_id = p_customer_id
      and og.garment_type = 'PANT'
    order by o.created_at desc nulls last, o.order_id desc, og.garment_id desc
    limit 1
    for update of og;
    if not found then
      raise exception 'No pant order exists to update.';
    end if;
    insert into public.customer_quantity_history (customer_id, garment_type, quantity)
    values (p_customer_id, 'PANT', v_previous_quantity);
    update public.order_garments
    set quantity = p_pant_quantity
    where garment_id = v_garment_id;
  end if;
end;
$$;

revoke all on function public.edit_customer_atomic(
  uuid, text, text, jsonb, jsonb, integer, integer
) from public, anon;
grant execute on function public.edit_customer_atomic(
  uuid, text, text, jsonb, jsonb, integer, integer
) to authenticated;

drop function public.get_customer_details(uuid);

create function public.get_customer_details(p_customer_id uuid)
returns table (
  customer_id uuid,
  customer_name text,
  phone_number text,
  shirt_quantity bigint,
  pant_quantity bigint,
  shirt_measurement_1 numeric,
  shirt_measurement_2 numeric,
  shirt_measurement_3 numeric,
  shirt_measurement_4 numeric,
  shirt_measurement_5 numeric,
  shirt_measurement_6 numeric,
  shirt_design_type text,
  shirt_inner_pocket boolean,
  shirt_sleeve_type text,
  pant_measurement_1 numeric,
  pant_measurement_2 numeric,
  pant_measurement_3 numeric,
  pant_measurement_4 numeric,
  pant_measurement_5 numeric,
  pant_measurement_6 numeric,
  pant_inner_pocket boolean,
  pant_pocket_position text,
  shirt_previous_quantities integer[],
  pant_previous_quantities integer[]
)
language sql
security invoker
set search_path = public
stable
as $$
  select
    c.customer_id,
    c.customer_name,
    c.phone_number,
    coalesce(sq.quantity, 0),
    coalesce(pq.quantity, 0),
    sp.measurement_1,
    sp.measurement_2,
    sp.measurement_3,
    sp.measurement_4,
    sp.measurement_5,
    sp.measurement_6,
    sp.design_type,
    sp.inner_pocket,
    sp.sleeve_type,
    pp.measurement_1,
    pp.measurement_2,
    pp.measurement_3,
    pp.measurement_4,
    pp.measurement_5,
    pp.measurement_6,
    pp.inner_pocket,
    pp.pocket_position,
    coalesce(sh.quantity_history, array[]::integer[]),
    coalesce(ph.quantity_history, array[]::integer[])
  from public.customers c
  left join lateral (
    select og.quantity::bigint as quantity
    from public.orders o
    join public.order_garments og on og.order_id = o.order_id
    where o.customer_id = c.customer_id and og.garment_type = 'SHIRT'
    order by o.created_at desc nulls last, o.order_id desc, og.garment_id desc
    limit 1
  ) sq on true
  left join lateral (
    select og.quantity::bigint as quantity
    from public.orders o
    join public.order_garments og on og.order_id = o.order_id
    where o.customer_id = c.customer_id and og.garment_type = 'PANT'
    order by o.created_at desc nulls last, o.order_id desc, og.garment_id desc
    limit 1
  ) pq on true
  left join public.customer_measurement_profiles sp
    on sp.customer_id = c.customer_id and sp.garment_type = 'SHIRT'
  left join public.customer_measurement_profiles pp
    on pp.customer_id = c.customer_id and pp.garment_type = 'PANT'
  left join lateral (
    select array_agg(h.quantity order by h.created_at, h.quantity_history_id) as quantity_history
    from public.customer_quantity_history h
    where h.customer_id = c.customer_id and h.garment_type = 'SHIRT'
  ) sh on true
  left join lateral (
    select array_agg(h.quantity order by h.created_at, h.quantity_history_id) as quantity_history
    from public.customer_quantity_history h
    where h.customer_id = c.customer_id and h.garment_type = 'PANT'
  ) ph on true
  where c.customer_id = p_customer_id;
$$;

revoke all on function public.get_customer_details(uuid) from public, anon;
grant execute on function public.get_customer_details(uuid) to authenticated;

commit;
