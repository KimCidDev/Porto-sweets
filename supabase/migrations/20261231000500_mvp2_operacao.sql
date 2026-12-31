-- MVP 2: compras, lotes, baixa automática de estoque e recibos

alter table compras add column if not exists simulada boolean not null default false;
alter table compras add column if not exists nota text;
alter table movimentos_estoque add column if not exists pedido_id uuid references pedidos(id);

-- Compra completa numa transação: compra + itens + entrada no estoque (atualiza custo médio pelo gatilho)
create or replace function public._lancar_compra(p jsonb, autor uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  fid uuid; cid uuid; it jsonb; q numeric; tot int;
begin
  if coalesce(trim(p->>'fornecedor'), '') <> '' then
    insert into fornecedores (nome) values (trim(p->>'fornecedor')) on conflict (nome) do update set nome = excluded.nome returning id into fid;
  end if;
  insert into compras (fornecedor_id, data, total_cents, recibo_path, leitura_status, leitura_bruta, criado_por, simulada, nota)
  values (fid, coalesce((p->>'data')::date, current_date), (p->>'total_cents')::int, p->>'recibo_path',
          case when p ? 'leitura_bruta' then 'confirmada' else 'manual' end, p->'leitura_bruta', autor,
          coalesce((p->>'simulada')::boolean, false), p->>'nota')
  returning id into cid;
  for it in select * from jsonb_array_elements(p->'itens') loop
    q := (it->>'qtd')::numeric; tot := (it->>'preco_total_cents')::int;
    if q is null or q <= 0 or tot is null or tot < 0 then raise exception 'item inválido: %', it; end if;
    if coalesce(it->>'ingrediente_id', it->>'embalagem_id') is null then raise exception 'item sem ingrediente ou embalagem: %', it; end if;
    insert into compra_itens (compra_id, ingrediente_id, embalagem_id, descricao_recibo, qtd, preco_total_cents)
    values (cid, it->>'ingrediente_id', it->>'embalagem_id', it->>'descricao', q, tot);
    insert into movimentos_estoque (ingrediente_id, embalagem_id, tipo, qtd, custo_unit, compra_id, criado_por, nota)
    values (it->>'ingrediente_id', it->>'embalagem_id', 'entrada', q, (tot / 100.0) / q, cid, autor, it->>'descricao');
    if it->>'embalagem_id' is not null then
      update embalagens set custo_unit = (tot / 100.0) / q where id = it->>'embalagem_id';
    end if;
    -- aprende o apelido do recibo
    if it->>'ingrediente_id' is not null and coalesce(it->>'descricao', '') <> '' then
      update ingredientes set apelidos = array(select distinct unnest(apelidos || array[upper(it->>'descricao')]))
      where id = it->>'ingrediente_id' and not (upper(it->>'descricao') = any(apelidos));
    end if;
  end loop;
  if (p->>'total_cents') is null then
    update compras set total_cents = (select sum(preco_total_cents) from compra_itens where compra_id = cid) where id = cid;
  end if;
  return cid;
end $$;
revoke execute on function public._lancar_compra(jsonb, uuid) from public, anon, authenticated;

create or replace function public.lancar_compra(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not e_equipe() then raise exception 'sem permissão'; end if;
  return _lancar_compra(p - 'simulada', auth.uid());
end $$;
revoke execute on function public.lancar_compra(jsonb) from public, anon;
grant execute on function public.lancar_compra(jsonb) to authenticated;

-- Lote de produção: grava o lote e tira do estoque os ingredientes da ficha
create or replace function public.registrar_lote(p_ficha text, p_lotes numeric, p_unidades int, p_perdas int default 0, p_minutos numeric default null, p_pedido uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare lid uuid; r numeric;
begin
  if not e_equipe() then raise exception 'sem permissão'; end if;
  if p_lotes is null or p_lotes <= 0 then raise exception 'quantidade de lotes inválida'; end if;
  select rendimento_un into r from fichas where id = p_ficha;
  if r is null then raise exception 'ficha não encontrada'; end if;
  insert into lotes (ficha_id, pedido_id, lotes, unidades_planejadas, unidades_reais, perdas, minutos, criado_por)
  values (p_ficha, p_pedido, p_lotes, round(p_lotes * r), p_unidades, coalesce(p_perdas, 0), p_minutos, auth.uid())
  returning id into lid;
  insert into movimentos_estoque (ingrediente_id, tipo, qtd, lote_id, criado_por, nota)
  select fi.ingrediente_id, 'saida', -(fi.qtd * p_lotes), lid, auth.uid(), 'lote ' || p_ficha
  from ficha_itens fi where fi.ficha_id = p_ficha;
  return lid;
end $$;
revoke execute on function public.registrar_lote(text, numeric, int, int, numeric, uuid) from public, anon;
grant execute on function public.registrar_lote(text, numeric, int, int, numeric, uuid) to authenticated;

-- Contagem de estoque: grava a diferença como ajuste (ou perda)
create or replace function public.ajustar_estoque(p_ingrediente text, p_contado numeric, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $$
declare atual numeric;
begin
  if not e_equipe() then raise exception 'sem permissão'; end if;
  select estoque into atual from ingredientes where id = p_ingrediente;
  if atual is null then raise exception 'ingrediente não encontrado'; end if;
  if p_contado = atual then return; end if;
  insert into movimentos_estoque (ingrediente_id, tipo, qtd, criado_por, nota)
  values (p_ingrediente, 'ajuste', p_contado - atual, auth.uid(), coalesce(p_nota, 'contagem'));
end $$;
revoke execute on function public.ajustar_estoque(text, numeric, text) from public, anon;
grant execute on function public.ajustar_estoque(text, numeric, text) to authenticated;

-- Quando o pedido fica pronto: baixa crostas (por unidade), forminhas, caixas e etiquetas
create or replace function public.baixar_ao_ficar_pronto() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'pronto' and old.status is distinct from 'pronto'
     and not exists (select 1 from movimentos_estoque where pedido_id = new.id) then
    -- crostas
    insert into movimentos_estoque (ingrediente_id, tipo, qtd, pedido_id, nota)
    select fi.ingrediente_id, 'saida', -sum(fi.qtd * (c->>'qty')::numeric * pi.qtd), new.id, 'crostas ' || new.numero
    from pedido_itens pi
    cross join lateral jsonb_array_elements(pi.conteudo) c
    join crostas cr on cr.id = c->>'crust'
    join ficha_itens fi on fi.ficha_id = cr.ficha_id
    where pi.pedido_id = new.id
    group by fi.ingrediente_id;
    -- forminhas
    insert into movimentos_estoque (embalagem_id, tipo, qtd, pedido_id, nota)
    values ('forminha', 'saida', -new.unidades, new.id, 'forminhas ' || new.numero);
    -- caixas e etiquetas
    insert into movimentos_estoque (embalagem_id, tipo, qtd, pedido_id, nota)
    select cx.embalagem_id, 'saida', -sum(pi.qtd), new.id, 'caixas ' || new.numero
    from pedido_itens pi join caixas cx on cx.id = pi.caixa_id
    where pi.pedido_id = new.id and cx.embalagem_id is not null group by cx.embalagem_id;
    insert into movimentos_estoque (embalagem_id, tipo, qtd, pedido_id, nota)
    select 'etiqueta', 'saida', -sum(pi.qtd), new.id, 'etiquetas ' || new.numero
    from pedido_itens pi where pi.pedido_id = new.id;
  end if;
  return new;
end $$;
revoke execute on function public.baixar_ao_ficar_pronto() from public, anon, authenticated;
drop trigger if exists pedidos_baixa_estoque on pedidos;
create trigger pedidos_baixa_estoque after update of status on pedidos for each row execute function baixar_ao_ficar_pronto();

-- Apagar a simulação (só admin): desfaz as compras simuladas e seus movimentos
create or replace function public.apagar_simulacao() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not e_admin() then raise exception 'sem permissão'; end if;
  update ingredientes i set estoque = i.estoque - m.q from (
    select ingrediente_id, sum(qtd) q from movimentos_estoque where compra_id in (select id from compras where simulada) and ingrediente_id is not null group by 1) m
  where i.id = m.ingrediente_id;
  update embalagens e set estoque = e.estoque - m.q from (
    select embalagem_id, sum(qtd) q from movimentos_estoque where compra_id in (select id from compras where simulada) and embalagem_id is not null group by 1) m
  where e.id = m.embalagem_id;
  delete from movimentos_estoque where compra_id in (select id from compras where simulada);
  delete from compras where simulada;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.apagar_simulacao() from public, anon;
grant execute on function public.apagar_simulacao() to authenticated;

-- Fichas técnicas editáveis só por admin (o custeio depende delas)
drop policy if exists equipe_insere on fichas;
drop policy if exists equipe_altera on fichas;
drop policy if exists equipe_insere on ficha_itens;
drop policy if exists equipe_altera on ficha_itens;
drop policy if exists admin_escreve on fichas;
drop policy if exists admin_escreve on ficha_itens;
create policy admin_escreve on fichas for all to authenticated using (e_admin()) with check (e_admin());
create policy admin_escreve on ficha_itens for all to authenticated using (e_admin()) with check (e_admin());

-- Recibos: bucket privado, só a equipe lê e grava
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('recibos', 'recibos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;
drop policy if exists recibos_le on storage.objects;
drop policy if exists recibos_grava on storage.objects;
create policy recibos_le on storage.objects for select to authenticated using (bucket_id = 'recibos' and public.e_equipe());
create policy recibos_grava on storage.objects for insert to authenticated with check (bucket_id = 'recibos' and public.e_equipe());
