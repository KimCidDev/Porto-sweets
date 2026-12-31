// Porto Sweets — código comum das Edge Functions
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export const ORIGENS = [
  "https://portosweets.ca",
  "https://www.portosweets.ca",
  "https://app.portosweets.ca",
  "http://localhost:8765",
];
export const FUSO = "America/Edmonton";
export const STATUS_ABERTOS = ["recebido", "confirmado", "em_producao", "pronto", "em_entrega"];

export function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGENS.includes(o) ? o : ORIGENS[0],
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8" },
  });
}

export function admin(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY")!;
  return createClient(url, key, { auth: { persistSession: false } });
}

// Data de hoje (AAAA-MM-DD) e hora atual no fuso de Calgary
export function agoraCalgary(): { data: string; hora: number } {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { data: `${g("year")}-${g("month")}-${g("day")}`, hora: Number(g("hour")) % 24 };
}

export function somaDias(data: string, n: number): string {
  const d = new Date(data + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function diaSemana(data: string): number { // 0 = domingo
  return new Date(data + "T12:00:00Z").getUTCDay();
}

// Códigos postais de Calgary (FSA T1Y, T2*, T3*)
export function cepCalgary(cep: string): boolean {
  return /^T(1Y|2[A-Z]|3[A-Z])\d[A-Z] ?\d[A-Z]\d$/i.test((cep ?? "").trim());
}

export type Config = Record<string, any>;
export async function lerConfig(db: SupabaseClient): Promise<Config> {
  const { data, error } = await db.from("config").select("chave, valor");
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((r: any) => [r.chave, r.valor]));
}

// Unidades já comprometidas por data (pedidos pagos + checkouts abertos há menos de 45 min)
export async function ocupacaoPorData(db: SupabaseClient, de: string, ate: string): Promise<Record<string, number>> {
  const limite = new Date(Date.now() - 45 * 60 * 1000).toISOString();
  const { data, error } = await db.from("pedidos")
    .select("data_entrega, unidades, status, criado_em")
    .gte("data_entrega", de).lte("data_entrega", ate)
    .not("status", "in", "(cancelado,expirado)");
  if (error) throw error;
  const out: Record<string, number> = {};
  for (const p of data ?? []) {
    if (p.status === "aguardando_pagamento" && p.criado_em < limite) continue;
    out[p.data_entrega] = (out[p.data_entrega] ?? 0) + p.unidades;
  }
  return out;
}

// Datas disponíveis para entrega/retirada
export async function datasDisponiveis(db: SupabaseClient, cfg: Config, dias = 35) {
  const agora = agoraCalgary();
  const antecedenciaDias = Math.ceil(Number(cfg.antecedencia_horas ?? 48) / 24) + (agora.hora >= 18 ? 1 : 0);
  const inicio = somaDias(agora.data, antecedenciaDias);
  const fim = somaDias(inicio, dias);
  const abertos: number[] = cfg.dias_semana_abertos ?? [1, 2, 3, 4, 5, 6];
  const capPadrao = Number(cfg.capacidade_dia_un ?? 200);
  const [{ data: agenda }, ocupado] = await Promise.all([
    db.from("agenda_dias").select("*").gte("data", inicio).lte("data", fim),
    ocupacaoPorData(db, inicio, fim),
  ]);
  const especiais = Object.fromEntries((agenda ?? []).map((a: any) => [a.data, a]));
  const out: { data: string; restante: number }[] = [];
  for (let d = inicio; d <= fim; d = somaDias(d, 1)) {
    const esp = especiais[d];
    if (esp?.bloqueado) continue;
    if (!esp && !abertos.includes(diaSemana(d))) continue;
    const cap = esp?.capacidade_un ?? capPadrao;
    const restante = cap - (ocupado[d] ?? 0);
    if (restante > 0) out.push({ data: d, restante });
  }
  return out;
}

// Necessidade de ingredientes de uma lista de combinações {fudge, crust, qty}
export async function necessidade(db: SupabaseClient, combos: { fudge: string; crust: string; qty: number }[]) {
  const [{ data: rec }, { data: cro }, { data: fichas }, { data: itens }] = await Promise.all([
    db.from("recheios").select("id, ficha_id, ativo"),
    db.from("crostas").select("id, ficha_id, ativo"),
    db.from("fichas").select("id, rendimento_un"),
    db.from("ficha_itens").select("ficha_id, ingrediente_id, qtd"),
  ]);
  const rend = Object.fromEntries((fichas ?? []).map((f: any) => [f.id, Number(f.rendimento_un)]));
  const porFicha: Record<string, { ing: string; qtd: number }[]> = {};
  for (const i of itens ?? []) (porFicha[i.ficha_id] ??= []).push({ ing: i.ingrediente_id, qtd: Number(i.qtd) });
  const recMap = Object.fromEntries((rec ?? []).map((r: any) => [r.id, r]));
  const croMap = Object.fromEntries((cro ?? []).map((c: any) => [c.id, c]));
  const total: Record<string, number> = {};
  const add = (ficha: string | null, un: number) => {
    if (!ficha) return;
    for (const it of porFicha[ficha] ?? []) total[it.ing] = (total[it.ing] ?? 0) + (it.qtd / rend[ficha]) * un;
  };
  for (const c of combos) {
    add(recMap[c.fudge]?.ficha_id ?? null, c.qty);
    add(croMap[c.crust]?.ficha_id ?? null, c.qty);
  }
  return { total, recMap, croMap, porFicha, rend };
}

// Estoque livre = estoque − necessidade dos pedidos pagos ainda não produzidos
export async function estoqueLivre(db: SupabaseClient) {
  const [{ data: ings }, { data: abertos }] = await Promise.all([
    db.from("ingredientes").select("id, estoque"),
    db.from("pedidos").select("id, pedido_itens(qtd, conteudo)").in("status", ["recebido", "confirmado"]),
  ]);
  const combos: any[] = [];
  for (const p of abertos ?? []) for (const it of (p as any).pedido_itens ?? [])
    for (const c of it.conteudo) combos.push({ ...c, qty: c.qty * it.qtd });
  const { total } = await necessidade(db, combos);
  const livre: Record<string, number> = {};
  for (const i of ings ?? []) livre[i.id] = Number(i.estoque) - (total[i.id] ?? 0);
  return livre;
}

export function centavos(n: number): number { return Math.round(n); }
