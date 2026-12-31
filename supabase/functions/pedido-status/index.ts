// GET /pedido-status?numero=PS-0001&t=<token> — página de confirmação do cliente (só com o token do pedido)
import { admin, cors, json } from "./lib.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  const u = new URL(req.url);
  const numero = u.searchParams.get("numero") ?? "";
  const token = u.searchParams.get("t") ?? "";
  if (!/^PS-\d{4,}$/.test(numero) || !/^[a-f0-9]{36}$/.test(token)) return json(req, { erro: "nao_encontrado" }, 404);
  const db = admin();
  const { data: p } = await db.from("pedidos")
    .select("numero, status, tipo_entrega, data_entrega, janela, subtotal_cents, desconto_cents, frete_cents, total_cents, codigo_promo, pedido_itens(nome, qtd, conteudo)")
    .eq("numero", numero).eq("token", token).maybeSingle();
  if (!p) return json(req, { erro: "nao_encontrado" }, 404);
  return json(req, p);
});
