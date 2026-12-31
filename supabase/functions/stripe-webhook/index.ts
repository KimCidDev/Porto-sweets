// POST /stripe-webhook — confirma pagamentos. Verifica a assinatura, relê a sessão no Stripe e só então muda o pedido.
import Stripe from "npm:stripe@17";
import { admin } from "./lib.ts";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { httpClient: Stripe.createFetchHttpClient() });
const cripto = Stripe.createSubtleCryptoProvider();

async function enviar(email: Record<string, unknown>, rotulo: string) {
  const chave = Deno.env.get("RESEND_API_KEY");
  if (!chave) { console.warn(`${rotulo}: RESEND_API_KEY ausente`); return; }
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "Porto Sweets <pedidos@portosweets.ca>", reply_to: "hello@portosweets.ca", ...email }),
    });
    const corpo = await r.text();
    if (!r.ok) console.error(`${rotulo}: resend`, r.status, corpo);
    else console.log(`${rotulo}: enviado`, corpo);
  } catch (e) { console.error(`${rotulo}: falhou`, e); }
}

async function avisar(assunto: string, texto: string) {
  const para = Deno.env.get("AVISO_EMAILS");
  if (!para) { console.warn("aviso: AVISO_EMAILS ausente"); return; }
  await enviar({ to: para.split(",").map((x) => x.trim()).filter(Boolean), subject: assunto, text: texto }, "aviso");
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const din = (c: number, en: boolean) => new Intl.NumberFormat(en ? "en-CA" : "pt-BR", { style: "currency", currency: "CAD" }).format(c / 100);
const dataLonga = (d: string, en: boolean) => new Intl.DateTimeFormat(en ? "en-CA" : "pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(d + "T12:00:00Z"));

// E-mail de confirmação para o cliente, no idioma em que ele comprou
async function confirmarCliente(db: any, p: any, livemode: boolean) {
  const { data: cli } = await db.from("clientes").select("nome, email").eq("id", p.cliente_id).single();
  if (!cli?.email) return;
  const [{ data: itens }, { data: rec }, { data: cro }] = await Promise.all([
    db.from("pedido_itens").select("nome, qtd, conteudo").eq("pedido_id", p.id),
    db.from("recheios").select("id, nome_pt, nome_en"),
    db.from("crostas").select("id, nome_pt, nome_en"),
  ]);
  const en = p.idioma === "en";
  const nome = (lista: any[], id: string) => { const x = (lista ?? []).find((r) => r.id === id); return x ? (en ? x.nome_en : x.nome_pt) : id; };
  const primeiro = esc(String(cli.nome).split(" ")[0]);
  const link = `https://portosweets.ca/#/pedido/${p.numero}?t=${p.token}`;
  const quando = `${dataLonga(p.data_entrega, en)}${p.janela ? ` · ${esc(p.janela)}` : ""}`;
  const onde = p.tipo_entrega === "retirada"
    ? (en ? "Pickup in Calgary — we’ll send you the exact location before the day." : "Retirada em Calgary — enviamos o local exato antes do dia.")
    : `${en ? "Delivery to" : "Entrega em"} ${esc(p.endereco)}, ${esc(p.cep)}`;
  const T = en ? {
    assunto: `Your Porto Sweets order ${p.numero} is confirmed`, ola: `Hi ${primeiro}!`,
    intro: "Your payment went through and your brigadeiros are in our production queue. Every box is hand-rolled for you.",
    pedido: "Order", quando: "When", caixas: "Your boxes", desconto: "Discount", frete: "Delivery", total: "Total paid",
    prox: "We’ll reach you by phone or WhatsApp to confirm the details. Need to change something? Just reply to this email.",
    btn: "See order status", pol: "Cancellation policy", teste: "TEST ORDER — no real charge.",
  } : {
    assunto: `Seu pedido Porto Sweets ${p.numero} está confirmado`, ola: `Oi, ${primeiro}!`,
    intro: "Seu pagamento foi aprovado e seus brigadeiros já estão na nossa fila de produção. Cada caixa é enrolada à mão para você.",
    pedido: "Pedido", quando: "Quando", caixas: "Suas caixas", desconto: "Desconto", frete: "Entrega", total: "Total pago",
    prox: "Vamos falar com você por telefone ou WhatsApp para confirmar os detalhes. Precisa mudar algo? É só responder este e-mail.",
    btn: "Ver status do pedido", pol: "Política de cancelamento", teste: "PEDIDO DE TESTE — nada foi cobrado de verdade.",
  };
  const linhasCaixas = (itens ?? []).map((it: any) => `
    <tr><td style="padding:12px 0 4px;font-weight:600;color:#2b1a14">${it.qtd}× ${esc(it.nome)}</td></tr>
    <tr><td style="padding:0 0 12px;color:#6b5a52;font-size:14px;line-height:1.6">${it.conteudo.map((c: any) => `${c.qty}× ${esc(nome(rec, c.fudge))}${c.crust === "sem-crosta" ? "" : ` + ${esc(nome(cro, c.crust))}`}`).join("<br>")}</td></tr>`).join("");
  const linha = (rotulo: string, valor: string, forte = false) =>
    `<tr><td style="padding:6px 0;color:${forte ? "#2b1a14" : "#6b5a52"};${forte ? "font-weight:700;font-size:17px" : ""}">${rotulo}</td><td align="right" style="padding:6px 0;color:#2b1a14;${forte ? "font-weight:700;font-size:17px" : ""}">${valor}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#fbf8f3;font-family:Helvetica,Arial,sans-serif;color:#2b1a14">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf8f3;padding:32px 12px"><tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fffdf9;border-radius:20px;padding:32px;border:1px solid #ece4da">
    <tr><td align="center" style="padding-bottom:16px"><img src="https://portosweets.ca/apple-touch-icon.png" width="72" height="72" alt="Porto Sweets" style="border-radius:50%"></td></tr>
    ${livemode ? "" : `<tr><td align="center" style="padding-bottom:12px;color:#b81d3d;font-size:12px;font-weight:700">${T.teste}</td></tr>`}
    <tr><td style="font-family:Georgia,serif;font-size:26px;font-weight:700;padding-bottom:8px">${T.ola}</td></tr>
    <tr><td style="font-size:16px;line-height:1.6;color:#2b1a14;padding-bottom:20px">${T.intro}</td></tr>
    <tr><td style="border-top:1px solid #ece4da;padding-top:16px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${linha(T.pedido, `<b>${p.numero}</b>`)}
      ${linha(T.quando, quando)}
    </table><p style="margin:4px 0 0;color:#6b5a52;font-size:14px;line-height:1.5">${onde}</p></td></tr>
    <tr><td style="padding-top:16px;border-top:1px solid #ece4da;margin-top:16px"><div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#e23a55;font-weight:700;padding-top:4px">${T.caixas}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${linhasCaixas}</table></td></tr>
    <tr><td style="border-top:1px solid #ece4da;padding-top:10px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${p.desconto_cents ? linha(`${T.desconto} (${esc(p.codigo_promo)})`, `−${din(p.desconto_cents, en)}`) : ""}
      ${p.tipo_entrega === "entrega" ? linha(T.frete, p.frete_cents ? din(p.frete_cents, en) : (en ? "Free" : "Grátis")) : ""}
      ${linha(T.total, din(p.total_cents, en), true)}
    </table></td></tr>
    <tr><td style="font-size:15px;line-height:1.6;color:#2b1a14;padding:20px 0">${T.prox}</td></tr>
    <tr><td align="center" style="padding-bottom:8px"><a href="${link}" style="display:inline-block;background:#e23a55;color:#ffffff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:999px">${T.btn}</a></td></tr>
  </table>
  <p style="color:#6b5a52;font-size:12px;line-height:1.6;margin:16px 0 0">Porto Sweets · Calgary, AB · <a href="mailto:hello@portosweets.ca" style="color:#6b5a52">hello@portosweets.ca</a> · <a href="https://portosweets.ca/#/cancelamento" style="color:#6b5a52">${T.pol}</a></p>
  </td></tr></table></body></html>`;
  const texto = `${T.ola}\n\n${T.intro}\n\n${T.pedido}: ${p.numero}\n${T.quando}: ${dataLonga(p.data_entrega, en)} ${p.janela ?? ""}\n${onde.replace(/<[^>]+>/g, "")}\n\n${(itens ?? []).map((it: any) => `${it.qtd}× ${it.nome}`).join("\n")}\n\n${T.total}: ${din(p.total_cents, en)}\n\n${T.prox}\n${link}`;
  await enviar({ to: [cli.email], subject: T.assunto, html, text: texto }, "cliente");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("método", { status: 405 });
  const assinatura = req.headers.get("stripe-signature");
  const bruto = await req.text();
  let evento: Stripe.Event;
  try {
    evento = await stripe.webhooks.constructEventAsync(bruto, assinatura!, Deno.env.get("STRIPE_WEBHOOK_SECRET")!, undefined, cripto);
  } catch (e) {
    console.error("assinatura inválida", e);
    return new Response("assinatura inválida", { status: 400 });
  }

  const db = admin();
  const { data: visto } = await db.from("stripe_eventos").select("id").eq("id", evento.id).maybeSingle();
  if (visto) return new Response("ok (repetido)");

  try {
    if (evento.type.startsWith("checkout.session.")) {
      const ref = evento.data.object as Stripe.Checkout.Session;
      // Estado atual direto do Stripe, nunca o payload (eventos podem chegar fora de ordem)
      const s = await stripe.checkout.sessions.retrieve(ref.id, { expand: ["payment_intent.latest_charge.balance_transaction"] });
      const pedidoId = s.metadata?.pedido_id ?? s.client_reference_id;
      const { data: p } = await db.from("pedidos").select("*").eq("id", pedidoId).maybeSingle();
      if (!p) return new Response("pedido ainda não gravado", { status: 500 }); // Stripe tenta de novo
      if (p.stripe_session_id && p.stripe_session_id !== s.id) return new Response("sessão não confere", { status: 400 });

      if (s.payment_status === "paid") {
        if (s.amount_total !== p.total_cents) {
          console.error("valor diferente", s.amount_total, p.total_cents);
          await avisar(`[Porto Sweets] ATENÇÃO ${p.numero}: valor pago diferente`, `Pago ${s.amount_total} x esperado ${p.total_cents}. Confira no Stripe.`);
        }
        const pi = s.payment_intent as Stripe.PaymentIntent | null;
        const charge = pi?.latest_charge as Stripe.Charge | null;
        const bt = charge?.balance_transaction as Stripe.BalanceTransaction | null;
        // compare-and-set: só avança se ainda estiver aguardando (ou expirado por atraso do webhook)
        const { data: mudou } = await db.from("pedidos").update({
          status: "recebido", pago_em: new Date().toISOString(), stripe_session_id: s.id,
          stripe_payment_intent: pi?.id ?? null, stripe_taxa_cents: bt?.fee ?? null, stripe_liquido_cents: bt?.net ?? null,
          livemode: s.livemode,
        }).eq("id", p.id).in("status", ["aguardando_pagamento", "expirado"]).select("id");
        if (mudou?.length) {
          if (p.codigo_promo) {
            const { data: c } = await db.from("codigos_promo").select("usos").eq("codigo", p.codigo_promo).single();
            await db.from("codigos_promo").update({ usos: (c?.usos ?? 0) + 1 }).eq("codigo", p.codigo_promo);
          }
          const { data: itens } = await db.from("pedido_itens").select("nome, qtd").eq("pedido_id", p.id);
          await avisar(
            `[Porto Sweets] Novo pedido ${p.numero} — ${p.tipo_entrega} ${p.data_entrega}`,
            `${p.numero} pago (CA$ ${(p.total_cents / 100).toFixed(2)}).\n` +
            `${(itens ?? []).map((i: any) => `${i.qtd}× ${i.nome}`).join("\n")}\n` +
            `${p.tipo_entrega === "entrega" ? `Entrega: ${p.endereco} ${p.cep}` : "Retirada"} — ${p.data_entrega} ${p.janela ?? ""}\n` +
            `${s.livemode ? "" : "(PEDIDO DE TESTE)\n"}Abrir no sistema: https://app.portosweets.ca/#/pedidos/${p.numero}`,
          );
          await confirmarCliente(db, p, s.livemode);
        }
      } else if (s.status === "expired" && p.status === "aguardando_pagamento") {
        await db.from("pedidos").update({ status: "expirado" }).eq("id", p.id).eq("status", "aguardando_pagamento");
      } else if (evento.type === "checkout.session.async_payment_failed") {
        await db.from("pedidos").update({ status: "cancelado", observacoes: "pagamento recusado" }).eq("id", p.id).eq("status", "aguardando_pagamento");
      }
    }
    await db.from("stripe_eventos").insert({ id: evento.id, tipo: evento.type });
    return new Response("ok");
  } catch (e) {
    console.error(e);
    return new Response("erro", { status: 500 });
  }
});
