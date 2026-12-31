// POST /stripe-webhook — confirma pagamentos. Verifica a assinatura, relê a sessão no Stripe e só então muda o pedido.
import Stripe from "npm:stripe@17";
import { admin } from "./lib.ts";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { httpClient: Stripe.createFetchHttpClient() });
const cripto = Stripe.createSubtleCryptoProvider();

async function avisar(assunto: string, texto: string) {
  const chave = Deno.env.get("RESEND_API_KEY");
  const para = Deno.env.get("AVISO_EMAILS"); // "kim@portosweets.ca,gabriel@portosweets.ca"
  if (!chave || !para) return;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "Porto Sweets <pedidos@portosweets.ca>", to: para.split(","), subject: assunto, text: texto }),
  }).catch((e) => console.error("aviso falhou", e));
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
