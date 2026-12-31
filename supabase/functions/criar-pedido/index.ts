// POST /criar-pedido — valida tudo no servidor, grava o pedido e abre o Stripe Checkout
import { admin, cepCalgary, cors, datasDisponiveis, estoqueLivre, json, lerConfig, necessidade } from "./lib.ts";

type Combo = { fudge: string; crust: string; qty: number };
type ItemIn = { caixa: string; qtd: number; nome?: string; conteudo: Combo[] };

const SITE = "https://portosweets.ca";
const ERRO = (req: Request, codigo: string, extra: Record<string, unknown> = {}, status = 400) =>
  json(req, { erro: codigo, ...extra }, status);

async function stripe(path: string, params: Record<string, string>, idem?: string) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idem ? { "Idempotency-Key": idem } : {}),
    },
    body: new URLSearchParams(params),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`stripe ${r.status}: ${body?.error?.message}`);
  return body;
}
async function stripeGet(path: string) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${Deno.env.get("STRIPE_SECRET_KEY")}` },
  });
  return await r.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return ERRO(req, "metodo", {}, 405);
  let corpo: any;
  try { corpo = await req.json(); } catch { return ERRO(req, "json_invalido"); }

  const db = admin();
  try {
    const itens: ItemIn[] = corpo.itens ?? [];
    const ent = corpo.entrega ?? {};
    const cli = corpo.cliente ?? {};
    const idioma = corpo.idioma === "en" ? "en" : "pt";
    const chave = String(corpo.chave_idempotencia ?? "").slice(0, 80) || null;

    // 0. Repetição do mesmo envio: devolve o checkout já criado
    if (chave) {
      const { data: ja } = await db.from("pedidos").select("numero, token, stripe_session_id, status").eq("chave_idempotencia", chave).maybeSingle();
      if (ja?.stripe_session_id) {
        const s = await stripeGet(`checkout/sessions/${ja.stripe_session_id}`);
        if (s.status === "open") return json(req, { numero: ja.numero, url: s.url });
        if (s.status === "complete") return json(req, { numero: ja.numero, pago: true, url: `${SITE}/#/pedido/${ja.numero}?t=${ja.token}` });
        return ERRO(req, "checkout_expirado", {}, 409);
      }
    }

    // 1. Dados básicos
    if (!itens.length || itens.length > 20) return ERRO(req, "carrinho_vazio");
    if (!cli.nome || String(cli.nome).trim().length < 2) return ERRO(req, "nome");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cli.email ?? "")) return ERRO(req, "email");
    const telefone = String(cli.telefone ?? "").replace(/[^\d+]/g, "");
    if (telefone.replace(/\D/g, "").length < 10) return ERRO(req, "telefone");
    if (!["entrega", "retirada"].includes(ent.tipo)) return ERRO(req, "tipo_entrega");
    if (ent.tipo === "entrega") {
      if (!ent.endereco || String(ent.endereco).trim().length < 6) return ERRO(req, "endereco");
      if (!cepCalgary(ent.cep)) return ERRO(req, "cep_fora_area");
    }

    // 2. Catálogo e conteúdo das caixas
    const cfg = await lerConfig(db);
    const { data: caixas } = await db.from("caixas").select("*").eq("ativo", true);
    const cxMap = Object.fromEntries((caixas ?? []).map((c: any) => [c.id, c]));
    const combos: Combo[] = [];
    let unidades = 0, subtotal = 0;
    for (const it of itens) {
      const cx = cxMap[it.caixa];
      const qtd = Math.floor(Number(it.qtd));
      if (!cx || !(qtd >= 1 && qtd <= 20)) return ERRO(req, "caixa_invalida");
      const soma = (it.conteudo ?? []).reduce((s, c) => s + Math.floor(Number(c.qty)), 0);
      if (soma !== cx.tamanho) return ERRO(req, "conteudo_invalido", { caixa: it.caixa });
      for (const c of it.conteudo) combos.push({ fudge: c.fudge, crust: c.crust, qty: Math.floor(Number(c.qty)) * qtd });
      unidades += cx.tamanho * qtd;
      subtotal += cx.preco_cents * qtd;
    }
    const nec = await necessidade(db, combos);
    for (const c of combos) {
      if (!nec.recMap[c.fudge]?.ativo) return ERRO(req, "sabor_indisponivel", { fudge: c.fudge });
      if (!nec.croMap[c.crust]?.ativo) return ERRO(req, "crosta_indisponivel", { crust: c.crust });
    }

    // 3. Agenda de capacidade
    const datas = await datasDisponiveis(db, cfg);
    const dia = datas.find((d) => d.data === ent.data);
    if (!dia) return ERRO(req, "data_indisponivel");
    if (dia.restante < unidades) return ERRO(req, "capacidade", { restante: dia.restante });

    // 4. Estoque mínimo (quando o controle estiver ligado)
    if (cfg.controle_estoque === true) {
      const livre = await estoqueLivre(db);
      const falta = Object.entries(nec.total).filter(([ing, q]) => (livre[ing] ?? 0) < q).map(([ing]) => ing);
      if (falta.length) return ERRO(req, "estoque", { ingredientes: falta });
    }

    // 5. Cliente (reaproveita pelo e-mail)
    const email = String(cli.email).trim().toLowerCase();
    let { data: cliente } = await db.from("clientes").select("id").ilike("email", email).limit(1).maybeSingle();
    if (!cliente) {
      const { data: novo, error } = await db.from("clientes").insert({
        nome: String(cli.nome).trim().slice(0, 120), email, telefone,
        aceita_novidades: !!cli.aceita_novidades, origem: corpo.origem ? String(corpo.origem).slice(0, 40) : "site",
      }).select("id").single();
      if (error) throw error;
      cliente = novo;
    } else if (cli.aceita_novidades) {
      await db.from("clientes").update({ aceita_novidades: true, telefone }).eq("id", cliente.id);
    }

    // 6. Código promocional
    let desconto = 0, promo: any = null;
    const codigo = String(corpo.codigo ?? "").trim().toUpperCase();
    if (codigo) {
      const { data: p } = await db.from("codigos_promo").select("*").eq("codigo", codigo).maybeSingle();
      const agora = new Date().toISOString();
      if (!p || !p.ativo || (p.inicio && agora < p.inicio) || (p.fim && agora > p.fim)) return ERRO(req, "codigo_invalido");
      if (p.max_usos && p.usos >= p.max_usos) return ERRO(req, "codigo_esgotado");
      if (p.um_por_cliente) {
        const { count } = await db.from("pedidos").select("id", { count: "exact", head: true })
          .eq("codigo_promo", codigo).eq("cliente_id", cliente!.id).not("status", "in", "(aguardando_pagamento,cancelado,expirado)");
        if ((count ?? 0) > 0) return ERRO(req, "codigo_ja_usado");
      }
      const elegivel = itens.reduce((s, it) => {
        const cx = cxMap[it.caixa];
        return s + (!p.min_tamanho_caixa || cx.tamanho >= p.min_tamanho_caixa ? cx.preco_cents * it.qtd : 0);
      }, 0);
      if (!elegivel) return ERRO(req, "codigo_minimo", { min_tamanho_caixa: p.min_tamanho_caixa });
      desconto = p.tipo === "pct" ? Math.round(elegivel * Number(p.valor) / 100) : Math.min(elegivel, Math.round(Number(p.valor) * 100));
      promo = p;
    }

    // 7. Frete, custo estimado e piso de margem
    const frete = ent.tipo === "entrega" && subtotal < Number(cfg.frete_gratis_a_partir_cents ?? 30000)
      ? Number(cfg.frete_cents ?? 1500) : 0;
    const total = subtotal - desconto + frete;
    const { data: ings } = await db.from("ingredientes").select("id, custo_unit");
    const { data: embs } = await db.from("embalagens").select("id, custo_unit");
    const custoIng = Object.fromEntries((ings ?? []).map((i: any) => [i.id, Number(i.custo_unit)]));
    const custoEmb = Object.fromEntries((embs ?? []).map((e: any) => [e.id, Number(e.custo_unit)]));
    let custo = Object.entries(nec.total).reduce((s, [ing, q]) => s + q * (custoIng[ing] ?? 0), 0);
    custo += unidades * (custoEmb.forminha ?? 0);
    for (const it of itens) custo += it.qtd * ((custoEmb[cxMap[it.caixa].embalagem_id] ?? 0) + (custoEmb.etiqueta ?? 0));
    const custoCents = Math.round(custo * 100);
    if (promo) {
      const margem = (subtotal - desconto - custoCents) / Math.max(subtotal - desconto, 1) * 100;
      if (margem < Number(promo.piso_margem_pct)) return ERRO(req, "codigo_invalido");
    }

    // 8. Grava o pedido (status aguardando_pagamento)
    const { data: pedido, error: ePed } = await db.from("pedidos").insert({
      chave_idempotencia: chave, cliente_id: cliente!.id, tipo_entrega: ent.tipo, data_entrega: ent.data,
      janela: ent.janela ? String(ent.janela).slice(0, 40) : null,
      endereco: ent.tipo === "entrega" ? String(ent.endereco).slice(0, 200) : null,
      cep: ent.tipo === "entrega" ? String(ent.cep).toUpperCase().replace(/\s/g, "") : null,
      idioma, observacoes: corpo.observacoes ? String(corpo.observacoes).slice(0, 500) : null,
      unidades, subtotal_cents: subtotal, desconto_cents: desconto, frete_cents: frete, gst_cents: 0,
      total_cents: total, codigo_promo: promo?.codigo ?? null, custo_estimado_cents: custoCents,
    }).select("id, numero, token").single();
    if (ePed) throw ePed;
    const { error: eIt } = await db.from("pedido_itens").insert(itens.map((it) => ({
      pedido_id: pedido.id, caixa_id: it.caixa, qtd: it.qtd, preco_unit_cents: cxMap[it.caixa].preco_cents,
      nome: String(it.nome ?? `Caixa ${cxMap[it.caixa].tamanho}`).slice(0, 80),
      conteudo: it.conteudo.map((c) => ({ fudge: c.fudge, crust: c.crust, qty: Math.floor(Number(c.qty)) })),
    })));
    if (eIt) throw eIt;

    // 9. Stripe Checkout (hospedado)
    const p: Record<string, string> = {
      mode: "payment",
      client_reference_id: pedido.id,
      customer_email: email,
      locale: idioma === "en" ? "en" : "pt-BR",
      success_url: `${SITE}/#/pedido/${pedido.numero}?t=${pedido.token}`,
      cancel_url: `${SITE}/#/checkout?cancelado=1`,
      expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
      "metadata[pedido_id]": pedido.id,
      "metadata[numero]": pedido.numero,
      "payment_intent_data[metadata][pedido_id]": pedido.id,
      "payment_intent_data[metadata][numero]": pedido.numero,
      "payment_intent_data[description]": `Porto Sweets ${pedido.numero}`,
    };
    const porCaixa: Record<string, number> = {};
    for (const it of itens) porCaixa[it.caixa] = (porCaixa[it.caixa] ?? 0) + it.qtd;
    let n = 0;
    for (const [cx, q] of Object.entries(porCaixa)) {
      p[`line_items[${n}][price]`] = cxMap[cx].stripe_price_id;
      p[`line_items[${n}][quantity]`] = String(q);
      n++;
    }
    if (frete > 0) {
      p[`line_items[${n}][price]`] = cfg.stripe_preco_frete;
      p[`line_items[${n}][quantity]`] = "1";
    }
    if (promo?.stripe_coupon_id) p["discounts[0][coupon]"] = promo.stripe_coupon_id;

    const sessao = await stripe("checkout/sessions", p, `checkout-${pedido.id}`);
    if (sessao.amount_total !== total) {
      await db.from("pedidos").update({ status: "cancelado", observacoes: `valor divergente: stripe ${sessao.amount_total} x ${total}` }).eq("id", pedido.id);
      console.error("valor divergente", sessao.amount_total, total);
      return ERRO(req, "valor_divergente", {}, 500);
    }
    await db.from("pedidos").update({ stripe_session_id: sessao.id, livemode: !!sessao.livemode }).eq("id", pedido.id);
    return json(req, { numero: pedido.numero, url: sessao.url });
  } catch (e) {
    console.error(e);
    return ERRO(req, "falha_interna", {}, 500);
  }
});
