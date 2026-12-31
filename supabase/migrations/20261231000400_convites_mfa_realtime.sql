-- Convites: só e-mails convidados ganham acesso ao criar a conta; o resto nasce sem acesso
create table convites (
  email text primary key check (email = lower(email)),
  papel text not null check (papel in ('admin','producao')),
  nome text,
  criado_em timestamptz not null default now(),
  usado_em timestamptz
);
alter table convites enable row level security;
create policy admin_convites on convites for all to authenticated using (e_admin()) with check (e_admin());

create or replace function public.novo_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
declare c convites;
begin
  select * into c from convites where email = lower(new.email);
  insert into perfis (id, nome, papel, ativo)
  values (new.id, coalesce(c.nome, new.raw_user_meta_data->>'nome', split_part(new.email,'@',1)), coalesce(c.papel, 'producao'), c.email is not null);
  if c.email is not null then update convites set usado_em = now() where email = c.email; end if;
  return new;
end $$;
revoke execute on function public.novo_perfil() from public, anon, authenticated;

-- Acesso aos dados exige o segundo fator (aal2)
create or replace function public.e_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt()->>'aal','aal1') = 'aal2' and exists (select 1 from perfis where id = auth.uid() and ativo);
$$;
create or replace function public.e_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt()->>'aal','aal1') = 'aal2' and exists (select 1 from perfis where id = auth.uid() and ativo and papel = 'admin');
$$;
revoke execute on function public.e_equipe(), public.e_admin() from public, anon;
grant execute on function public.e_equipe(), public.e_admin() to authenticated;

drop policy if exists perfil_proprio on perfis;
create policy perfil_proprio on perfis for select to authenticated using (id = auth.uid() or e_admin());

alter table pedidos add column if not exists notas_internas text;
alter publication supabase_realtime add table pedidos;

insert into convites (email, papel, nome) values ('hello@portosweets.ca', 'admin', 'Kim');
