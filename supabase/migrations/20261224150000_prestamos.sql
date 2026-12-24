-- El grupo entra con una única cuenta. El permiso va en app_metadata, que solo se puede
-- cambiar con la clave secreta: registrarse por libre en el proyecto no da acceso a nada.
create function public.is_group() returns boolean
language sql stable set search_path = ''
as $$ select coalesce((select auth.jwt()) -> 'app_metadata' ->> 'prestamos', '') = 'si' $$;

create table public.people (
  id   bigint generated always as identity primary key,
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60)
);
create unique index people_name_unique on public.people (lower(name));

create table public.loans (
  id          bigint generated always as identity primary key,
  item        text not null check (item = btrim(item) and char_length(item) between 1 and 120),
  notes       text not null default '' check (char_length(notes) <= 500),
  photo_path  text unique,
  owner_id    bigint not null references public.people (id),
  borrower_id bigint not null references public.people (id),
  lent_at     date not null,
  returned_at date,
  constraint loans_not_self check (owner_id <> borrower_id)
);
create index loans_owner on public.loans (owner_id);
create index loans_borrower on public.loans (borrower_id);

alter table public.people enable row level security;
alter table public.loans enable row level security;

revoke all on public.people, public.loans from anon, authenticated;
grant select, insert on public.people to authenticated;
grant select, insert, delete on public.loans to authenticated;
grant update (returned_at) on public.loans to authenticated;

create policy "grupo" on public.people for all to authenticated
  using ((select public.is_group())) with check ((select public.is_group()));
create policy "grupo" on public.loans for all to authenticated
  using ((select public.is_group())) with check ((select public.is_group()));

-- Guarda el préstamo y, si hace falta, crea a quien lo recibe: todo o nada.
create function public.add_loan(
  owner_id bigint, borrower_name text, item text, notes text, lent_at date, photo_path text
) returns bigint
language plpgsql security invoker set search_path = ''
as $$
declare
  borrower bigint;
  new_id bigint;
begin
  insert into public.people (name) values (btrim(add_loan.borrower_name))
    on conflict (lower(name)) do nothing;
  select p.id into borrower from public.people p
    where lower(p.name) = lower(btrim(add_loan.borrower_name));
  insert into public.loans (owner_id, borrower_id, item, notes, lent_at, photo_path)
    values (add_loan.owner_id, borrower, btrim(add_loan.item), btrim(add_loan.notes),
            add_loan.lent_at, add_loan.photo_path)
    returning id into new_id;
  return new_id;
end $$;

revoke execute on function public.add_loan from public, anon;
grant execute on function public.add_loan to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', false, 5242880, array['image/jpeg']);

create policy "grupo ve fotos" on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and (select public.is_group()));
create policy "grupo sube fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and (select public.is_group()));
create policy "grupo borra fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and (select public.is_group()));
