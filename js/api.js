// Porto Sweets — conversa com o sistema (Supabase Edge Functions)
import { FUDGES, CRUSTS } from './data.js';

export const API = 'https://pzxnsrcuqwqiozbgiemf.supabase.co/functions/v1';

let dispo = null;
let carregando = null;
let falhou = false;
export const dispoFalhou = () => falhou;

// O que o site pode oferecer agora: datas com capacidade, sabores com estoque, frete
export function disponibilidade(force = false) {
  if (dispo && !force) return Promise.resolve(dispo);
  if (carregando && !force) return carregando;
  carregando = fetch(`${API}/disponibilidade`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http ' + r.status))))
    .then((d) => { dispo = d; falhou = false; aplicarIndisponiveis(d); return d; })
    .catch((e) => { console.warn('disponibilidade', e); carregando = null; falhou = true; return null; });
  return carregando;
}
export const dispoAtual = () => dispo;

// Esconde do site recheios e crostas sem estoque
function aplicarIndisponiveis(d) {
  const fora = (lista, ids) => { for (let i = lista.length - 1; i >= 0; i--) if (ids.includes(lista[i].id)) lista.splice(i, 1); };
  if (d.recheios_indisponiveis?.length && FUDGES.length - d.recheios_indisponiveis.length > 0) fora(FUDGES, d.recheios_indisponiveis);
  if (d.crostas_indisponiveis?.length && CRUSTS.length - d.crostas_indisponiveis.length > 0) fora(CRUSTS, d.crostas_indisponiveis);
}

export async function criarPedido(corpo) {
  const r = await fetch(`${API}/criar-pedido`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
  let d = {};
  try { d = await r.json(); } catch (e) { /* resposta vazia */ }
  if (!r.ok || !d.url) throw Object.assign(new Error(d.erro || 'falha'), { codigo: d.erro || 'falha', extra: d });
  return d;
}

export async function statusPedido(numero, token) {
  const r = await fetch(`${API}/pedido-status?numero=${encodeURIComponent(numero)}&t=${encodeURIComponent(token)}`);
  if (!r.ok) return null;
  return r.json();
}
