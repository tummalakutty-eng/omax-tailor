begin;

create or replace function public.create_customer_order_with_payment_atomic(
  p_customer_name text,
  p_phone_number text,
  p_garments jsonb,
  p_order_date timestamptz default null,
  p_order_status varchar default 'PENDING',
  p_notes text default null,
  p_total_amount numeric default null,
  p_advance_amount numeric default null,
  p_payment_method varchar default null
)
returns table (
  created_customer_id uuid,
  created_order_id uuid,
  created_order_number bigint
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_customer_id uuid;
  v_order_id uuid;
  v_order_number bigint;
  v_payment_method varchar;
begin
  if p_total_amount is not null
     and (p_total_amount < 0 or p_total_amount <> round(p_total_amount, 2)) then
    raise exception 'Total Amount must be non-negative and use no more than two decimal places.';
  end if;
  if p_advance_amount is not null
     and (p_advance_amount < 0 or p_advance_amount <> round(p_advance_amount, 2)) then
    raise exception 'Advance Amount must be non-negative and use no more than two decimal places.';
  end if;
  if p_total_amount is not null
     and p_advance_amount is not null
     and p_advance_amount > p_total_amount then
    raise exception 'Advance amount cannot exceed the total amount.';
  end if;

  if coalesce(p_advance_amount, 0) > 0 then
    v_payment_method := upper(btrim(coalesce(p_payment_method, '')));
    if v_payment_method not in ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER') then
      raise exception 'A valid payment method is required for an advance payment.';
    end if;
  end if;

  select created_customer_id, created_order_id, created_order_number
  into v_customer_id, v_order_id, v_order_number
  from public.create_customer_order_atomic(
    p_customer_name,
    p_phone_number,
    p_garments,
    p_order_date,
    p_order_status,
    p_notes
  );

  update public.orders
  set total_amount = coalesce(p_total_amount, 0)
  where order_id = v_order_id;

  if coalesce(p_advance_amount, 0) > 0 then
    insert into public.payments (
      order_id,
      amount,
      payment_method,
      payment_date
    )
    values (
      v_order_id,
      p_advance_amount,
      v_payment_method,
      now()
    );
  end if;

  return query select v_customer_id, v_order_id, v_order_number;
end;
$$;

revoke all on function public.create_customer_order_with_payment_atomic(
  text, text, jsonb, timestamptz, varchar, text, numeric, numeric, varchar
) from public, anon;
grant execute on function public.create_customer_order_with_payment_atomic(
  text, text, jsonb, timestamptz, varchar, text, numeric, numeric, varchar
) to authenticated;

create or replace function public.edit_customer_with_payment_atomic(
  p_customer_id uuid,
  p_customer_name text,
  p_phone_number text,
  p_shirt_profile jsonb,
  p_pant_profile jsonb,
  p_shirt_quantity integer,
  p_pant_quantity integer,
  p_total_amount numeric default null,
  p_advance_amount numeric default null,
  p_payment_method varchar default null
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_order_id uuid;
  v_total_amount numeric;
  v_paid_before numeric := 0;
  v_payment_method varchar;
begin
  if p_total_amount is not null
     and (p_total_amount < 0 or p_total_amount <> round(p_total_amount, 2)) then
    raise exception 'Total Amount must be non-negative and use no more than two decimal places.';
  end if;
  if p_advance_amount is not null
     and (p_advance_amount < 0 or p_advance_amount <> round(p_advance_amount, 2)) then
    raise exception 'Advance Amount must be non-negative and use no more than two decimal places.';
  end if;

  if coalesce(p_advance_amount, 0) > 0 then
    v_payment_method := upper(btrim(coalesce(p_payment_method, '')));
    if v_payment_method not in ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER') then
      raise exception 'A valid payment method is required for an advance payment.';
    end if;
  end if;

  perform public.edit_customer_atomic(
    p_customer_id,
    p_customer_name,
    p_phone_number,
    p_shirt_profile,
    p_pant_profile,
    p_shirt_quantity,
    p_pant_quantity
  );

  if p_total_amount is null and coalesce(p_advance_amount, 0) = 0 then
    return;
  end if;

  select o.order_id, o.total_amount
  into v_order_id, v_total_amount
  from public.orders o
  where o.customer_id = p_customer_id
  order by o.created_at desc nulls last, o.order_id desc
  limit 1
  for update;
  if not found then
    raise exception 'No order exists for this customer to update payment details.';
  end if;

  select coalesce(sum(payment.amount), 0)
  into v_paid_before
  from public.payments payment
  where payment.order_id = v_order_id;

  if p_total_amount is not null then
    if p_total_amount < v_paid_before then
      raise exception 'Total amount cannot be less than payments already recorded.';
    end if;
    v_total_amount := p_total_amount;
    update public.orders
    set total_amount = v_total_amount
    where order_id = v_order_id;
  end if;

  if coalesce(p_advance_amount, 0) > 0 then
    if v_paid_before + p_advance_amount > v_total_amount then
      raise exception 'Advance amount cannot exceed the remaining order balance.';
    end if;

    insert into public.payments (
      order_id,
      amount,
      payment_method,
      payment_date
    )
    values (
      v_order_id,
      p_advance_amount,
      v_payment_method,
      now()
    );
  end if;
end;
$$;

revoke all on function public.edit_customer_with_payment_atomic(
  uuid, text, text, jsonb, jsonb, integer, integer, numeric, numeric, varchar
) from public, anon;
grant execute on function public.edit_customer_with_payment_atomic(
  uuid, text, text, jsonb, jsonb, integer, integer, numeric, numeric, varchar
) to authenticated;

notify pgrst, 'reload schema';

commit;
