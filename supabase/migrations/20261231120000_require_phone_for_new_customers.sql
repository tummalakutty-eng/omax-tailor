begin;

create or replace function public.require_customer_phone_number()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(new.phone_number, '')), '') is null then
    raise exception 'Customer phone number is required.';
  end if;

  return new;
end;
$$;

revoke all on function public.require_customer_phone_number()
  from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'customers_require_phone_number'
      and tgrelid = 'public.customers'::regclass
      and not tgisinternal
  ) then
    create trigger customers_require_phone_number
      before insert on public.customers
      for each row
      execute function public.require_customer_phone_number();
  end if;
end;
$$;

commit;
