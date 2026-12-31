import { t, L, money, fmtDate, lang } from '../i18n.js';
import { productById, boxById, DELIVERY_FEE, FREE_SHIPPING, GST } from '../data.js';
import { criarPedido, disponibilidade, dispoAtual, dispoFalhou, statusPedido } from '../api.js';
import { ICON, esc, thumbHTML, hydrate, comboName, giftbox, toast } from '../ui.js';
import { cart, account } from '../store.js';
import { confetti, splash } from '../paint.js';

const itemTitle = (it) => (it.kind === 'product' ? L(productById(it.productId)?.name) : t('cart.custom'));

// ---------------------------------------------------------------- carrinho
function freeBar() {
  const left = cart.toFree();
  const pct = Math.min(100, (cart.subtotal() / FREE_SHIPPING) * 100);
  return `<div class="freebar"><p>${left > 0 ? t('cart.toFree', { n: `<b>${money(left)}</b>` }) : `<b class="ok">${t('cart.freeOk')}</b>`}</p><div class="progress"><span style="width:${pct}%"></span></div></div>`;
}

export function renderCart() {
  const est = cart.totals('delivery');
  if (!cart.items.length) {
    return `<section class="cart wrap page-pad"><header class="page-head"><h1 class="display-2">${t('cart.title')}</h1></header>
      <div class="empty-state card">${thumbHTML('morango', 'perolas', 'big')}<p>${t('cart.empty')}</p><a class="btn btn-primary" href="#/montador">${ICON.dice} ${t('cart.emptyCta')}</a><a class="btn-text" href="#/loja">${t('nav.shop')} →</a></div></section>`;
  }
  return `<section class="cart wrap page-pad">
    <header class="page-head"><h1 class="display-2">${t('cart.title')}</h1></header>
    <div class="cart-grid">
      <ul class="cart-list">${cart.items.map((it) => {
        const box = boxById(it.boxId);
        const shown = it.contents.slice(0, 4);
        return `<li class="cart-item card" data-uid="${it.uid}">
          <div class="ci-box">${giftbox(box.id, it.contents, { thumbs: false, lid: it.kind === 'product' ? 'framboesa' : 'marinho' })}</div>
          <div class="ci-info">
            <h3>${esc(itemTitle(it))}</h3>
            <p class="muted">${t('cart.boxOf', { n: box.size })}</p>
            <ul class="ci-contents">${shown.map((c) => `<li>${thumbHTML(c.fudge, c.crust, 'mini')}<span>${comboName(c.fudge, c.crust)}</span><b>×${c.qty}</b></li>`).join('')}${it.contents.length > 4 ? `<li class="more">+${it.contents.length - 4}</li>` : ''}</ul>
          </div>
          <div class="ci-side">
            <b class="ci-price">${money(cart.linePrice(it))}</b>
            <div class="stepper" data-q="${it.uid}"><button type="button" data-step="-1" aria-label="-">${ICON.minus}</button><output>${it.qty}</output><button type="button" data-step="1" aria-label="+">${ICON.plus}</button></div>
            <button type="button" class="btn-text danger" data-rm="${it.uid}">${t('cart.remove')}</button>
          </div>
        </li>`;
      }).join('')}</ul>
      <aside class="summary card">
        <h2>${t('co.summary')}</h2>
        ${freeBar()}
        <div class="sum-row"><span>${t('cart.subtotal')}</span><b>${money(est.sub)}</b></div>
        <div class="sum-row"><span>${t('co.ship')}</span><b>${est.ship ? money(est.ship) : t('co.free')}</b></div>
        ${GST ? `<div class="sum-row"><span>${t('co.gst')}</span><b>${money(est.gst)}</b></div>` : ''}
        <div class="sum-row total"><span>${t('cart.estTotal')}</span><b>${money(est.total)}</b></div>
        <p class="muted small">${t('cart.shipNote')}</p>
        <a class="btn btn-primary btn-wide" href="#/checkout">${ICON.lock} ${t('cart.checkout')}</a>
        <a class="btn-text" href="#/loja">${t('cart.continue')}</a>
      </aside>
    </div>
  </section>`;
}
export function mountCart(root, params, rerender) {
  root.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { cart.remove(rm.dataset.rm); rerender(); return; }
    const st = e.target.closest('[data-step]');
    const q = st && st.closest('[data-q]');
    if (q) {
      const it = cart.items.find((i) => i.uid === q.dataset.q);
      cart.setQty(it.uid, it.qty + +st.dataset.step);
      rerender();
    }
  });
  hydrate(root);
}

// ---------------------------------------------------------------- checkout
const co = { step: 1, name: '', email: '', phone: '', method: 'pickup', address: '', postal: '', date: '', time: '', notes: '', promo: '', consent: false };
const SLOTS_PADRAO = ['10h–13h', '13h–17h', '17h–20h'];
const slots = () => dispoAtual()?.janelas?.length ? dispoAtual().janelas : SLOTS_PADRAO;
const gstRow = (tt) => (GST ? `<div class="sum-row"><span>${t('co.gst')}</span><b>${money(tt.gst)}</b></div>` : '');

function summary() {
  const tt = cart.totals(co.method);
  return `<aside class="summary card">
    <h2>${t('co.summary')}</h2>
    <ul class="sum-items">${cart.items.map((it) => `<li><span>${it.qty} × ${esc(itemTitle(it))} <small>(${boxById(it.boxId).size})</small></span><b>${money(cart.linePrice(it))}</b></li>`).join('')}</ul>
    <div class="sum-row"><span>${t('cart.subtotal')}</span><b>${money(tt.sub)}</b></div>
    <div class="sum-row"><span>${t('co.ship')}</span><b>${tt.ship ? money(tt.ship) : t('co.free')}</b></div>
    ${co.method === 'delivery' ? freeBar() : ''}
    ${gstRow(tt)}
    <div class="sum-row total"><span>${t('co.total')}</span><b>${money(tt.total)}</b></div>
  </aside>`;
}

function field(id, label, type = 'text', extra = '') {
  return `<label class="field"><span>${label}</span><input id="${id}" name="${id}" type="${type}" value="${esc(co[id] ?? '')}" ${extra}><em class="err" data-err="${id}"></em></label>`;
}

function dateField() {
  const d = dispoAtual();
  if (!d) return `<label class="field"><span>${t('co.date')}</span><select id="date" disabled><option>${dispoFalhou() ? t('co.offline') : t('co.dateLoading')}</option></select><em class="err" data-err="date">${dispoFalhou() ? `<button type="button" class="btn-text" data-retry>↻</button>` : ''}</em></label>`;
  const units = cart.items.reduce((s, i) => s + boxById(i.boxId).size * i.qty, 0);
  const datas = (d.datas || []).filter((x) => x.restante >= units);
  if (!datas.length) return `<label class="field"><span>${t('co.date')}</span><select id="date" disabled><option>${t('co.dateNone')}</option></select><em class="err" data-err="date"></em></label>`;
  if (co.date && !datas.some((x) => x.data === co.date)) co.date = '';
  return `<label class="field"><span>${t('co.date')}</span><select id="date"><option value="">${t('co.datePick')}</option>${datas.map((x) => `<option value="${x.data}" ${co.date === x.data ? 'selected' : ''}>${fmtDate(x.data)}</option>`).join('')}</select><em class="err" data-err="date"></em></label>`;
}

function stepBody() {
  if (co.step === 1) {
    const u = account.data.user;
    if (u && !co.name) { co.name = u.name; co.email = u.email; co.phone = u.phone || ''; }
    return `<div class="co-step">${field('name', t('co.name'), 'text', 'autocomplete="name"')}${field('email', t('co.email'), 'email', 'autocomplete="email"')}${field('phone', t('co.phone'), 'tel', 'autocomplete="tel"')}
      <div class="co-nav"><a class="btn-text" href="#/carrinho">${ICON.back} ${t('nav.cart')}</a><button class="btn btn-primary" data-next>${t('co.next')} ${ICON.arrow}</button></div></div>`;
  }
  if (co.step === 2) {
    return `<div class="co-step">
      <div class="methods">
        <label class="method ${co.method === 'pickup' ? 'on' : ''}"><input type="radio" name="method" value="pickup" ${co.method === 'pickup' ? 'checked' : ''}>${ICON.pin}<span><b>${t('co.pickup')}</b><small>${t('co.pickupX')}</small></span></label>
        <label class="method ${co.method === 'delivery' ? 'on' : ''}"><input type="radio" name="method" value="delivery" ${co.method === 'delivery' ? 'checked' : ''}>${ICON.truck}<span><b>${t('co.delivery')}</b><small>${cart.shipping('delivery') ? '+' + money(DELIVERY_FEE) : t('co.free')} · ${t('co.deliveryX', { free: money(FREE_SHIPPING) })}</small></span></label>
      </div>
      ${co.method === 'delivery' ? `<div class="two">${field('address', t('co.address'), 'text', 'autocomplete="street-address"')}${field('postal', t('co.postal'), 'text', 'autocomplete="postal-code" maxlength="7"')}</div>` : ''}
      <div class="two">${dateField()}
        <label class="field"><span>${t('co.time')}</span><select id="time">${slots().map((s) => `<option ${co.time === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
      <label class="field"><span>${t('co.notes')}</span><textarea id="notes" rows="2" placeholder="${esc(t('co.notesPh'))}">${esc(co.notes)}</textarea></label>
      <div class="co-nav"><button class="btn-text" data-back>${ICON.back} ${t('co.back')}</button><button class="btn btn-primary" data-next>${t('co.next')} ${ICON.arrow}</button></div></div>`;
  }
  const tt = cart.totals(co.method);
  const when = co.method === 'pickup' ? t('co.pickup') : `${t('co.delivery')} · ${esc(co.address)}, ${esc(co.postal.toUpperCase())}`;
  return `<div class="co-step">
    <h3>${t('co.review')}</h3>
    <dl class="co-review">
      <div><dt>${t('co.reviewWho')}</dt><dd>${esc(co.name)} · ${esc(co.email)} · ${esc(co.phone)}</dd><button type="button" class="btn-text" data-goto-step="1">${t('co.edit')}</button></div>
      <div><dt>${t('co.reviewWhen')}</dt><dd>${co.date ? fmtDate(co.date) : ''} · ${esc(co.time)}<br>${when}</dd><button type="button" class="btn-text" data-goto-step="2">${t('co.edit')}</button></div>
    </dl>
    <label class="field"><span>${t('co.promo')}</span><input id="promo" autocomplete="off" autocapitalize="characters" placeholder="${t('co.promoPh')}" value="${esc(co.promo)}" maxlength="24"><em class="err" data-err="promo"></em><small class="muted">${t('co.promoNote')}</small></label>
    <label class="check"><input type="checkbox" id="consent" ${co.consent ? 'checked' : ''}><span>${t('co.consent')}</span></label>
    <p class="muted small">${t('co.terms', { privacy: `<a href="#/privacidade" target="_blank">${t('co.privacyLink')}</a>`, refund: `<a href="#/cancelamento" target="_blank">${t('co.refundLink')}</a>` })}</p>
    <em class="err" data-err="geral"></em>
    <div class="co-nav"><button class="btn-text" data-back>${ICON.back} ${t('co.back')}</button><button class="btn btn-primary btn-pay" data-pay>${ICON.lock} ${t('co.payStripe', { total: money(tt.total) })}</button></div>
    <p class="secure">${ICON.lock} ${t('co.secureReal')}</p></div>`;
}

export function renderCheckout(params = {}) {
  if (!cart.items.length) return `<section class="wrap page-pad"><p>${t('co.emptyCart')}</p><a class="btn btn-primary" href="#/loja">${t('nav.shop')}</a></section>`;
  if (!co.time) co.time = slots()[0];
  return `<section class="checkout wrap page-pad">
    <header class="page-head"><h1 class="display-2">${t('co.title')}</h1></header>
    <ol class="co-steps">${[1, 2, 3].map((i) => `<li class="${co.step === i ? 'on' : co.step > i ? 'done' : ''}"><span>${i}</span>${t('co.s' + i)}</li>`).join('')}</ol>
    <div class="co-grid"><form class="co-form card" novalidate>${stepBody()}</form>${summary()}</div>
  </section>`;
}

const CEP_CALGARY = /^T(1Y|2[A-Z]|3[A-Z])\s?\d[A-Z]\d$/i;
const novaChave = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2));

export function mountCheckout(root, params, rerender) {
  if (params?.query?.cancelado) { toast(t('co.cancelled')); history.replaceState(null, '', '#/checkout'); co.step = 3; }
  const form = root.querySelector('.co-form');
  if (!form) return;
  if (!dispoAtual()) disponibilidade().then(() => { if (co.step === 2) rerender(); });
  root.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) { e.preventDefault(); disponibilidade(true).then(() => rerender()); } });
  const err = (id, msg) => { const e = form.querySelector(`[data-err="${id}"]`); if (e) e.textContent = msg || ''; return !msg; };
  const collect = () => {
    ['name', 'email', 'phone', 'address', 'postal', 'date', 'time', 'notes', 'promo'].forEach((k) => { const el = form.querySelector('#' + k); if (el) co[k] = el.value.trim(); });
    const c = form.querySelector('#consent'); if (c) co.consent = c.checked;
  };
  const validate = () => {
    collect();
    let ok = true;
    if (co.step === 1) {
      ok = err('name', co.name.length >= 2 ? '' : t('co.req')) & err('email', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(co.email) ? '' : (co.email ? t('co.emailErr') : t('co.req'))) & err('phone', co.phone.replace(/\D/g, '').length >= 10 ? '' : (co.phone ? t('err.telefone') : t('co.req')));
    } else if (co.step === 2) {
      if (co.method === 'delivery') ok = err('address', co.address.length >= 6 ? '' : t('co.req')) & err('postal', CEP_CALGARY.test(co.postal) ? '' : t('co.postalErr'));
      ok = err('date', co.date ? '' : t('co.datePick')) && ok;
    }
    return !!ok;
  };
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('change', (e) => {
    if (e.target.name === 'method') { collect(); co.method = e.target.value; rerender(); }
  });
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-next]')) { e.preventDefault(); if (validate()) { co.step++; rerender(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }
    if (e.target.closest('[data-back]')) { e.preventDefault(); collect(); co.step--; rerender(); }
    const g = e.target.closest('[data-goto-step]');
    if (g) { e.preventDefault(); collect(); co.step = +g.dataset.gotoStep; rerender(); }
    if (e.target.closest('[data-pay]')) { e.preventDefault(); pay(e); }
  });

  async function pay(ev) {
    collect();
    err('promo', ''); err('geral', '');
    const ov = document.getElementById('processing');
    ov.querySelector('p').textContent = t('co.redirect');
    ov.classList.add('show');
    splash(ev.clientX, ev.clientY, 10);
    // mesma chave enquanto o carrinho e os dados não mudarem: clicar duas vezes não cria dois pedidos
    const assinatura = JSON.stringify([cart.items, co.method, co.date, co.time, co.address, co.postal, co.email, co.promo.toUpperCase()]);
    let chave = sessionStorage.getItem('ps_chave');
    if (sessionStorage.getItem('ps_chave_assin') !== assinatura || !chave) { chave = novaChave(); sessionStorage.setItem('ps_chave', chave); sessionStorage.setItem('ps_chave_assin', assinatura); }
    try {
      const r = await criarPedido({
        chave_idempotencia: chave, idioma: lang,
        cliente: { nome: co.name, email: co.email, telefone: co.phone, aceita_novidades: co.consent },
        entrega: { tipo: co.method === 'delivery' ? 'entrega' : 'retirada', data: co.date, janela: co.time, endereco: co.address, cep: co.postal },
        itens: cart.items.map((i) => ({ caixa: i.boxId, qtd: i.qty, nome: itemTitle(i), conteudo: i.contents.map((c) => ({ fudge: c.fudge, crust: c.crust, qty: c.qty })) })),
        codigo: co.promo, observacoes: co.notes,
      });
      if (!account.data.user) account.login(co.name, co.email);
      account.update({ phone: co.phone });
      location.href = r.url; // página de pagamento do Stripe (ou a confirmação, se já pago)
    } catch (e) {
      ov.classList.remove('show');
      const c = e.codigo || 'falha';
      const msg = c === 'codigo_minimo' ? t('err.codigo_minimo', { n: e.extra?.min_tamanho_caixa })
        : c === 'capacidade' ? t('err.capacidade', { n: e.extra?.restante })
        : t('err.' + c) !== 'err.' + c ? t('err.' + c) : (e instanceof TypeError ? t('co.offline') : t('err.falha'));
      if (c.startsWith('codigo')) err('promo', msg);
      else err('geral', msg);
      if (['data_indisponivel', 'capacidade'].includes(c)) { disponibilidade(true); }
      if (c === 'checkout_expirado') sessionStorage.removeItem('ps_chave');
    }
  }
}

// ---------------------------------------------------------------- confirmação (pedido real, lido do sistema)
export function renderOrder(params) {
  const token = params.query?.t;
  if (!token) return `<section class="wrap page-pad"><p>${t('ok.notFound')}</p><a class="btn btn-primary" href="#/loja">${t('ok.shop')}</a></section>`;
  return `<section class="order-ok wrap page-pad"><div class="ok-card card" id="okCard">
    <img class="ok-seal" src="assets/logo-completo.webp" alt="Porto Sweets">
    <h1 class="display-2">${t('ok.waitTitle')}</h1><p class="lead">${t('ok.wait')}</p></div></section>`;
}
export function mountOrder(root, params) {
  const numero = params.id, token = params.query?.t;
  if (!token) return;
  let vivo = true, tentativas = 0;
  const card = root.querySelector('#okCard');
  const pinta = (p) => {
    const pago = !['aguardando_pagamento', 'expirado', 'cancelado'].includes(p.status);
    const combos = p.pedido_itens.flatMap((i) => i.conteudo).slice(0, 5);
    const when = p.tipo_entrega === 'retirada' ? t('ok.pickup', { date: fmtDate(p.data_entrega), time: p.janela || '' }) : t('ok.delivery', { date: fmtDate(p.data_entrega), time: p.janela || '', address: '' }).replace(/,\s*em\s*\.$|,\s*to\s*\.$/, '.');
    card.innerHTML = `<img class="ok-seal" src="assets/logo-completo.webp" alt="Porto Sweets">
      <h1 class="display-2">${pago ? t('ok.title') : t('ok.waitTitle')}</h1>
      <p class="lead">${pago ? t('ok.textReal', { id: `<b>${p.numero}</b>` }) : p.status === 'aguardando_pagamento' ? t('ok.wait') : t('ok.notPaid', { id: `<b>${p.numero}</b>` })}</p>
      <p class="ok-when"><span class="status">${t('st.' + p.status)}</span></p>
      <p class="ok-when">${p.tipo_entrega === 'retirada' ? ICON.pin : ICON.truck} ${when}</p>
      <div class="ok-trio">${combos.map((c) => thumbHTML(c.fudge, c.crust, 'mid')).join('')}</div>
      ${p.desconto_cents ? `<div class="sum-row"><span>${p.codigo_promo}</span><b>−${money(p.desconto_cents / 100)}</b></div>` : ''}
      <div class="sum-row total"><span>${t('co.total')}</span><b>${money(p.total_cents / 100)}</b></div>
      <div class="cta-row center">${pago ? `<a class="btn btn-primary" href="#/loja">${t('ok.shop')}</a>` : `<a class="btn btn-primary" href="#/carrinho">${t('ok.back')}</a>`}</div>`;
    hydrate(card);
    if (pago) {
      if (!account.order(p.numero)) {
        account.addOrder({ id: p.numero, token, at: new Date().toISOString(), items: cart.items.length ? cart.items.map((i) => ({ ...i })) : p.pedido_itens.map((i) => ({ contents: i.conteudo, qty: i.qtd })), method: p.tipo_entrega === 'retirada' ? 'pickup' : 'delivery', date: p.data_entrega, time: p.janela, totals: { total: p.total_cents / 100 } });
        cart.clear();
        sessionStorage.removeItem('ps_chave');
        Object.assign(co, { step: 1, notes: '', promo: '' });
        setTimeout(confetti, 300);
        if (window.gsap) window.gsap.from(card.querySelectorAll('.ok-trio .thumb'), { y: 40, opacity: 0, stagger: 0.08, ease: 'back.out(2)' });
      }
    }
    return pago || p.status !== 'aguardando_pagamento';
  };
  const ciclo = async () => {
    if (!vivo) return;
    const p = await statusPedido(numero, token).catch(() => null);
    if (!vivo) return;
    if (!p) { card.innerHTML = `<p>${t('ok.notFound')}</p><a class="btn btn-primary" href="#/loja">${t('ok.shop')}</a>`; return; }
    const final = pinta(p);
    // o webhook do Stripe costuma chegar em 1–5 s; consulta de novo por até ~1 min
    if (!final && ++tentativas < 20) setTimeout(ciclo, 3000);
  };
  ciclo();
  return () => { vivo = false; };
}

// ---------------------------------------------------------------- conta
let tab = 'orders';
export function renderAccount() {
  const u = account.data.user;
  if (!u) {
    return `<section class="account wrap page-pad"><div class="login card">
      <img class="login-seal" src="assets/logo-icone.webp" alt="">
      <h1 class="display-2">${t('acc.loginT')}</h1><p class="muted">${t('acc.loginX')}</p>
      <form id="login" novalidate>${field('name', t('co.name'))}${field('email', t('co.email'), 'email')}
      <button class="btn btn-primary btn-wide">${t('acc.enter')}</button></form></div></section>`;
  }
  const orders = account.data.orders, favs = account.data.favorites;
  if (tab === 'data') Object.assign(co, { name: u.name, email: u.email, phone: u.phone || '' });
  const body = tab === 'orders'
    ? (orders.length ? `<ul class="orders">${orders.map((o) => `<li class="order card"><div><b>${o.id}</b>${o.token ? `<a class="status" href="#/pedido/${o.id}?t=${o.token}">${t('acc.open').split(' ')[0] === 'Abrir' ? 'Ver status' : 'View status'} →</a>` : `<span class="status">${t('acc.status')}</span>`}<p class="muted small">${fmtDate(o.date)} · ${o.time} · ${o.method === 'pickup' ? t('co.pickup') : t('co.delivery')}</p></div>
        <div class="order-thumbs">${o.items.flatMap((i) => i.contents).slice(0, 4).map((c) => thumbHTML(c.fudge, c.crust, 'mini')).join('')}</div><b>${money(o.totals.total)}</b></li>`).join('')}</ul>`
      : `<div class="empty-state">${thumbHTML('coco', 'coco-ralado', 'big')}<p>${t('acc.noOrders')}</p><a class="btn btn-primary" href="#/loja">${t('nav.shop')}</a></div>`)
    : tab === 'favs'
      ? (favs.length ? `<div class="favs">${favs.map((f) => `<div class="fav card">${thumbHTML(f.fudge, f.crust, 'mid')}<p>${comboName(f.fudge, f.crust)}</p><button class="btn-text" data-open="${f.fudge}|${f.crust}">${t('acc.open')} →</button></div>`).join('')}</div>`
        : `<div class="empty-state">${thumbHTML('morango', 'acucar-rosa', 'big')}<p>${t('acc.noFavs')}</p><a class="btn btn-primary" href="#/montador">${t('nav.builder')}</a></div>`)
      : `<form id="profile" class="profile" novalidate>${field('name', t('co.name'))}${field('email', t('co.email'), 'email')}${field('phone', t('co.phone'), 'tel')}<button class="btn btn-primary">${t('acc.save')}</button></form>`;
  return `<section class="account wrap page-pad">
    <header class="page-head row"><div><p class="eyebrow">${t('acc.title')}</p><h1 class="display-2">${t('acc.hello', { name: esc(u.name.split(' ')[0]) })}</h1></div><button class="btn-text" id="logout">${t('acc.logout')}</button></header>
    <div class="tabs">${['orders', 'favs', 'data'].map((k) => `<button type="button" class="tab ${tab === k ? 'on' : ''}" data-tab="${k}">${t('acc.' + k)}${k === 'favs' && favs.length ? ` <small>${favs.length}</small>` : ''}</button>`).join('')}</div>
    <div class="tab-body">${body}</div>
  </section>`;
}
export function mountAccount(root, params, rerender) {
  const login = root.querySelector('#login');
  if (login) {
    login.addEventListener('submit', (e) => {
      e.preventDefault();
      const n = login.querySelector('#name').value.trim(), m = login.querySelector('#email').value.trim();
      login.querySelector('[data-err="name"]').textContent = n ? '' : t('co.req');
      login.querySelector('[data-err="email"]').textContent = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m) ? '' : t('co.emailErr');
      if (!n || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(m)) return;
      account.login(n, m);
      rerender();
    });
  }
  root.querySelector('#logout')?.addEventListener('click', () => { account.logout(); rerender(); });
  root.querySelector('.tabs')?.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { tab = b.dataset.tab; rerender(); } });
  root.querySelector('.favs')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (!b) return;
    import('../store.js').then(({ builder, saveBuilder }) => { [builder.fudge, builder.crust] = b.dataset.open.split('|'); saveBuilder(); location.hash = '#/montador'; });
  });
  const prof = root.querySelector('#profile');
  if (prof) prof.addEventListener('submit', (e) => {
    e.preventDefault();
    account.update({ name: prof.querySelector('#name').value.trim() || account.data.user.name, email: prof.querySelector('#email').value.trim() || account.data.user.email, phone: prof.querySelector('#phone').value.trim() });
    toast(t('acc.saved'));
    rerender();
  });
  hydrate(root);
}
