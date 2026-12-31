-- Porto Sweets — esquema inicial (MVP 1)
-- Valores em centavos de CAD. Quantidades em g, ml ou un.

create extension if not exists pgcrypto;

-- ---------- Equipe ----------
create table perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  nome text not null default '',
  papel text not null default 'producao' check (papel in ('admin','producao')),
  ativo boolean not null default false,          -- conta nova nasce sem acesso
  criado_em timestamptz not null default now()
);

create or replace function public.e_equipe() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfis where id = auth.uid() and ativo);
$$;
create or replace function public.e_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from perfis where id = auth.uid() and ativo and papel = 'admin');
$$;

create or replace function public.novo_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into perfis (id, nome) values (new.id, coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1)));
  return new;
end $$;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.novo_perfil();

-- ---------- Configuração ----------
create table config (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz not null default now()
);

-- ---------- Catálogo e custeio ----------
create table fornecedores (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  site text, nota text
);

create table ingredientes (
  id text primary key,                       -- slug: leite_cond
  nome text not null,
  unidade text not null check (unidade in ('g','ml','un')),
  custo_unit numeric(12,6) not null default 0,  -- CAD por unidade base (custo médio ponderado)
  estoque numeric(12,2) not null default 0,
  estoque_minimo numeric(12,2) not null default 0,
  alergenos text[] not null default '{}',
  apelidos text[] not null default '{}',     -- nomes que aparecem nos recibos
  ativo boolean not null default true
);

create table fichas (
  id text primary key,                       -- recheio:chocolate / crosta:granulado
  tipo text not null check (tipo in ('recheio','crosta')),
  nome text not null,
  rendimento_un numeric(8,2) not null,       -- unidades por lote (crosta: 1)
  gramas_un numeric(6,2),
  minutos_lote numeric(6,1) not null default 0,
  nota text
);

create table ficha_itens (
  ficha_id text references fichas(id) on delete cascade,
  ingrediente_id text references ingredientes(id),
  qtd numeric(12,3) not null check (qtd >= 0),
  primary key (ficha_id, ingrediente_id)
);

create table recheios (
  id text primary key,                       -- mesmo id do site (js/data.js)
  ficha_id text not null references fichas(id),
  nome_pt text not null, nome_en text not null,
  ativo boolean not null default true,
  ordem int not null default 0
);

create table crostas (
  id text primary key,
  ficha_id text references fichas(id),       -- null = sem crosta
  nome_pt text not null, nome_en text not null,
  ativo boolean not null default true,
  ordem int not null default 0
);

create table embalagens (
  id text primary key,
  nome text not null,
  custo_unit numeric(10,4) not null default 0,
  estoque numeric(10,0) not null default 0,
  estoque_minimo numeric(10,0) not null default 0
);

create table caixas (
  id text primary key,                       -- b9, b24, b50, b100
  tamanho int not null unique,
  preco_cents int not null check (preco_cents > 0),
  embalagem_id text references embalagens(id),
  stripe_product_id text, stripe_price_id text,
  ativo boolean not null default true
);

-- ---------- Agenda de capacidade ----------
create table agenda_dias (
  data date primary key,
  capacidade_un int,                          -- null = usa config.capacidade_dia_un
  bloqueado boolean not null default false,
  nota text
);

-- ---------- Vendas ----------
create table clientes (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  email text,
  telefone text,
  aceita_novidades boolean not null default false,
  origem text not null default 'site',
  criado_em timestamptz not null default now()
);
create index on clientes (lower(email));

create table codigos_promo (
  codigo text primary key,                    -- sempre maiúsculo
  tipo text not null check (tipo in ('pct','valor')),
  valor numeric(10,2) not null check (valor > 0),   -- 10 = 10% ou CA$10
  inicio timestamptz, fim timestamptz,
  max_usos int, usos int not null default 0,
  min_tamanho_caixa int,                      -- ex.: 24
  um_por_cliente boolean not null default true,
  piso_margem_pct numeric(5,2) not null default 40,
  canal text,                                 -- ex.: grupo AKI Brasileiros
  stripe_coupon_id text,
  ativo boolean not null default true
);

create sequence pedido_numero_seq start 1;

create table pedidos (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique default ('PS-' || lpad(nextval('pedido_numero_seq')::text, 4, '0')),
  token text not null unique default encode(gen_random_bytes(18), 'hex'),  -- acesso do cliente à página do pedido
  chave_idempotencia text unique,
  cliente_id uuid references clientes(id),
  status text not null default 'aguardando_pagamento' check (status in (
    'aguardando_pagamento','recebido','confirmado','em_producao','pronto','em_entrega','entregue','cancelado','expirado')),
  tipo_entrega text not null check (tipo_entrega in ('entrega','retirada')),
  data_entrega date not null,
  janela text,
  endereco text, cep text,
  idioma text not null default 'pt',
  observacoes text,
  unidades int not null,
  subtotal_cents int not null,
  desconto_cents int not null default 0,
  frete_cents int not null default 0,
  gst_cents int not null default 0,
  total_cents int not null,
  codigo_promo text references codigos_promo(codigo),
  custo_estimado_cents int,                   -- CMV no momento do pedido
  stripe_session_id text unique,
  stripe_payment_intent text,
  stripe_taxa_cents int,
  stripe_liquido_cents int,
  pago_em timestamptz,
  livemode boolean not null default false,    -- false = pedido de teste
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index on pedidos (data_entrega);
create index on pedidos (status);

create table pedido_itens (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references pedidos(id) on delete cascade,
  caixa_id text not null references caixas(id),
  nome text not null,
  qtd int not null check (qtd > 0),           -- número de caixas iguais
  preco_unit_cents int not null,
  conteudo jsonb not null                     -- [{fudge, crust, qty}]
);

create table pedido_etapas (
  id bigint generated always as identity primary key,
  pedido_id uuid not null references pedidos(id) on delete cascade,
  status text not null,
  em timestamptz not null default now(),
  por uuid references perfis(id),
  nota text
);
create index on pedido_etapas (pedido_id, em);

create table stripe_eventos (
  id text primary key,
  tipo text not null,
  recebido_em timestamptz not null default now()
);

-- ---------- Operação (usado a partir do MVP 2) ----------
create table compras (
  id uuid primary key default gen_random_uuid(),
  fornecedor_id uuid references fornecedores(id),
  data date not null default current_date,
  total_cents int,
  recibo_path text,
  leitura_status text not null default 'manual' check (leitura_status in ('manual','lendo','para_conferir','confirmada')),
  leitura_bruta jsonb,
  criado_por uuid references perfis(id),
  criado_em timestamptz not null default now()
);

create table compra_itens (
  id uuid primary key default gen_random_uuid(),
  compra_id uuid not null references compras(id) on delete cascade,
  ingrediente_id text references ingredientes(id),
  embalagem_id text references embalagens(id),
  descricao_recibo text,
  qtd numeric(12,3) not null,                 -- na unidade base
  preco_total_cents int not null
);

create table lotes (
  id uuid primary key default gen_random_uuid(),
  ficha_id text not null references fichas(id),
  pedido_id uuid references pedidos(id),
  data date not null default current_date,
  lotes numeric(6,2) not null default 1,
  unidades_planejadas int,
  unidades_reais int,
  perdas int not null default 0,
  minutos numeric(6,1),
  criado_por uuid references perfis(id),
  criado_em timestamptz not null default now()
);

create table movimentos_estoque (
  id bigint generated always as identity primary key,
  ingrediente_id text references ingredientes(id),
  embalagem_id text references embalagens(id),
  tipo text not null check (tipo in ('entrada','saida','ajuste','perda')),
  qtd numeric(12,3) not null,                 -- positiva entra, negativa sai
  custo_unit numeric(12,6),
  compra_id uuid references compras(id),
  lote_id uuid references lotes(id),
  nota text,
  criado_por uuid references perfis(id),
  criado_em timestamptz not null default now()
);

create table despesas (
  id uuid primary key default gen_random_uuid(),
  data date not null default current_date,
  categoria text not null,
  descricao text,
  valor_cents int not null,
  criado_por uuid references perfis(id)
);

-- ---------- Regras automáticas ----------
create or replace function public.tocar_atualizado() returns trigger language plpgsql set search_path = public as $$
begin new.atualizado_em = now(); return new; end $$;
create trigger pedidos_atualizado before update on pedidos for each row execute function tocar_atualizado();

-- Toda mudança de status gera uma linha em pedido_etapas (base do tempo por etapa)
create or replace function public.registrar_etapa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into pedido_etapas (pedido_id, status, por) values (new.id, new.status, auth.uid());
  end if;
  return new;
end $$;
create trigger pedidos_etapa after insert or update of status on pedidos
  for each row execute function registrar_etapa();

-- Entrada/saída de estoque atualiza saldo e custo médio ponderado
create or replace function public.aplicar_movimento() returns trigger
language plpgsql security definer set search_path = public as $$
declare saldo numeric; custo numeric;
begin
  if new.ingrediente_id is not null then
    select estoque, custo_unit into saldo, custo from ingredientes where id = new.ingrediente_id for update;
    if new.tipo = 'entrada' and new.custo_unit is not null and (saldo + new.qtd) > 0 then
      update ingredientes set custo_unit = ((greatest(saldo,0) * custo) + (new.qtd * new.custo_unit)) / (greatest(saldo,0) + new.qtd),
                              estoque = saldo + new.qtd where id = new.ingrediente_id;
    else
      update ingredientes set estoque = saldo + new.qtd where id = new.ingrediente_id;
    end if;
  elsif new.embalagem_id is not null then
    update embalagens set estoque = estoque + new.qtd where id = new.embalagem_id;
  end if;
  return new;
end $$;
create trigger movimento_aplicar after insert on movimentos_estoque
  for each row execute function aplicar_movimento();

-- ---------- Segurança (RLS) ----------
do $$
declare t text;
begin
  foreach t in array array['perfis','config','fornecedores','ingredientes','fichas','ficha_itens','recheios','crostas',
    'embalagens','caixas','agenda_dias','clientes','codigos_promo','pedidos','pedido_itens','pedido_etapas',
    'stripe_eventos','compras','compra_itens','lotes','movimentos_estoque','despesas'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Leitura: toda a equipe ativa
do $$
declare t text;
begin
  foreach t in array array['config','fornecedores','ingredientes','fichas','ficha_itens','recheios','crostas',
    'embalagens','caixas','agenda_dias','clientes','codigos_promo','pedidos','pedido_itens','pedido_etapas',
    'compras','compra_itens','lotes','movimentos_estoque','despesas'] loop
    execute format('create policy equipe_le on %I for select to authenticated using (e_equipe())', t);
  end loop;
end $$;

-- Escrita da operação: equipe ativa
do $$
declare t text;
begin
  foreach t in array array['fornecedores','ingredientes','fichas','ficha_itens','embalagens','agenda_dias','clientes',
    'pedidos','pedido_etapas','compras','compra_itens','lotes','movimentos_estoque','despesas'] loop
    execute format('create policy equipe_insere on %I for insert to authenticated with check (e_equipe())', t);
    execute format('create policy equipe_altera on %I for update to authenticated using (e_equipe()) with check (e_equipe())', t);
  end loop;
end $$;

-- Preços, catálogo, códigos, configuração e exclusões: só admin
do $$
declare t text;
begin
  foreach t in array array['config','recheios','crostas','caixas','codigos_promo'] loop
    execute format('create policy admin_escreve on %I for all to authenticated using (e_admin()) with check (e_admin())', t);
  end loop;
  foreach t in array array['fornecedores','ingredientes','fichas','ficha_itens','embalagens','agenda_dias','clientes',
    'pedidos','pedido_itens','pedido_etapas','compras','compra_itens','lotes','movimentos_estoque','despesas'] loop
    execute format('create policy admin_apaga on %I for delete to authenticated using (e_admin())', t);
  end loop;
end $$;

-- Perfis: cada um lê o seu; admin lê e altera todos
create policy perfil_proprio on perfis for select to authenticated using (id = auth.uid() or e_admin());
create policy perfil_admin on perfis for update to authenticated using (e_admin()) with check (e_admin());
-- pedido_itens só são criados pelo servidor (Edge Function com service role); equipe pode corrigir
create policy itens_altera on pedido_itens for update to authenticated using (e_equipe()) with check (e_equipe());
-- stripe_eventos: só o servidor. Sem políticas = ninguém do navegador lê ou escreve.

revoke all on function e_equipe(), e_admin() from anon;
