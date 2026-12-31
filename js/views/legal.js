// Políticas: privacidade, cancelamento/reembolso e alérgenos
import { L, t } from '../i18n.js';
import { FUDGES, CRUSTS, allergens } from '../data.js';

export const CONTATO = 'hello@portosweets.ca';
const ATUALIZADO = { pt: 'Atualizado em 31 de dezembro de 2026.', en: 'Updated December 31, 2026.' };

const PRIVACIDADE = {
  pt: `<h1 class="display-2">Política de privacidade</h1>
  <p class="lead">Usamos seus dados só para fazer e entregar o seu pedido. Não vendemos nem compartilhamos para publicidade.</p>
  <h2>O que coletamos</h2>
  <ul><li>Nome, e-mail e telefone, para confirmar o pedido e falar com você.</li>
  <li>Endereço e código postal, só quando você escolhe entrega.</li>
  <li>O conteúdo do pedido, a data e as observações que você escreve.</li>
  <li>Pagamento: os dados do cartão vão direto para o Stripe. Nós recebemos só a confirmação, sem número de cartão.</li></ul>
  <h2>Quem processa os dados por nós</h2>
  <ul><li><b>Stripe</b>: pagamentos.</li><li><b>Supabase</b>: banco de dados, hospedado no Canadá (região Canada Central).</li>
  <li><b>Resend</b>: e-mails sobre o pedido.</li><li><b>GitHub Pages</b>: hospedagem do site.</li></ul>
  <h2>Por quanto tempo</h2>
  <p>Guardamos os registros de pedidos e pagamentos por 6 anos, prazo exigido pela Receita do Canadá (CRA). Depois disso, os dados são apagados.</p>
  <h2>Novidades por e-mail</h2>
  <p>Só enviamos novidades se você marcar a opção no checkout. Cada e-mail traz como cancelar, e você pode pedir para sair a qualquer momento.</p>
  <h2>Seus direitos</h2>
  <p>Você pode pedir acesso, correção ou exclusão dos seus dados escrevendo para <a href="mailto:${CONTATO}">${CONTATO}</a>. Respondemos em até 30 dias. Seguimos a lei canadense de proteção de dados pessoais (PIPEDA).</p>
  <h2>Cookies</h2>
  <p>O site não usa cookies de rastreamento nem anúncios. O carrinho e o idioma ficam guardados só no seu navegador.</p>`,
  en: `<h1 class="display-2">Privacy policy</h1>
  <p class="lead">We use your data only to make and deliver your order. We never sell it or share it for advertising.</p>
  <h2>What we collect</h2>
  <ul><li>Name, email and phone, to confirm your order and reach you.</li>
  <li>Address and postal code, only when you choose delivery.</li>
  <li>Your order contents, date and notes.</li>
  <li>Payment: card details go straight to Stripe. We only receive the confirmation, never your card number.</li></ul>
  <h2>Who processes data for us</h2>
  <ul><li><b>Stripe</b>: payments.</li><li><b>Supabase</b>: database, hosted in Canada (Canada Central region).</li>
  <li><b>Resend</b>: order emails.</li><li><b>GitHub Pages</b>: website hosting.</li></ul>
  <h2>How long</h2>
  <p>We keep order and payment records for 6 years, as required by the Canada Revenue Agency. After that, the data is deleted.</p>
  <h2>News by email</h2>
  <p>We only send news if you tick the box at checkout. Every email tells you how to unsubscribe, and you can opt out at any time.</p>
  <h2>Your rights</h2>
  <p>You can ask to access, correct or delete your data by writing to <a href="mailto:${CONTATO}">${CONTATO}</a>. We reply within 30 days. We follow Canada’s personal information law (PIPEDA).</p>
  <h2>Cookies</h2>
  <p>This site uses no tracking or advertising cookies. Your cart and language are stored only in your browser.</p>`,
};

const CANCELAMENTO = {
  pt: `<h1 class="display-2">Cancelamento e reembolso</h1>
  <p class="lead">Cada caixa é feita à mão para o seu pedido. Por isso, o prazo para cancelar é antes de a produção começar.</p>
  <h2>Cancelar ou mudar a data</h2>
  <ul><li><b>Até 48 horas antes</b> da data escolhida: cancelamento com reembolso integral, ou troca de data sem custo.</li>
  <li><b>Menos de 48 horas antes</b>: a produção já começou e não há reembolso. Ainda tentamos trocar a data, se a agenda permitir.</li></ul>
  <p>Para cancelar ou mudar, escreva para <a href="mailto:${CONTATO}">${CONTATO}</a> com o número do pedido (PS-0000).</p>
  <h2>Problema com o pedido</h2>
  <p>Se algo chegar errado ou danificado, avise em até 24 horas com uma foto. Refazemos a caixa ou devolvemos o valor correspondente.</p>
  <h2>Entrega</h2>
  <p>Alguém precisa receber no endereço e na janela de horário escolhidos. Se não houver ninguém, combinamos uma nova entrega, que pode ter nova taxa.</p>
  <h2>Reembolsos</h2>
  <p>Os reembolsos voltam para o mesmo cartão em até 10 dias úteis, conforme o banco.</p>`,
  en: `<h1 class="display-2">Cancellation & refunds</h1>
  <p class="lead">Every box is hand-rolled for your order, so cancellations must happen before production starts.</p>
  <h2>Cancelling or changing the date</h2>
  <ul><li><b>Up to 48 hours before</b> your date: full refund, or a free date change.</li>
  <li><b>Less than 48 hours before</b>: production has started and the order can’t be refunded. We’ll still try to move the date if the schedule allows.</li></ul>
  <p>To cancel or change, email <a href="mailto:${CONTATO}">${CONTATO}</a> with your order number (PS-0000).</p>
  <h2>Problems with your order</h2>
  <p>If something arrives wrong or damaged, tell us within 24 hours with a photo. We’ll remake the box or refund the matching amount.</p>
  <h2>Delivery</h2>
  <p>Someone needs to be at the address during the chosen time window. If no one is there, we’ll arrange a new delivery, which may carry a new fee.</p>
  <h2>Refunds</h2>
  <p>Refunds go back to the same card within 10 business days, depending on your bank.</p>`,
};

function tabelaAlergenos() {
  const nomes = (l) => l.map((a) => t('alg.' + a)).join(', ') || '—';
  return `<h1 class="display-2">${L({ pt: 'Alérgenos', en: 'Allergens' })}</h1>
  <p class="lead">${L({ pt: 'Todos os brigadeiros levam leite condensado e manteiga. Nossa cozinha também usa castanhas, amendoim e soja, então qualquer sabor pode conter traços.', en: 'Every brigadeiro is made with condensed milk and butter. Our kitchen also handles tree nuts, peanuts and soy, so any flavour may contain traces.' })}</p>
  <div class="tbl"><table><thead><tr><th>${L({ pt: 'Recheio', en: 'Filling' })}</th><th>${L({ pt: 'Contém', en: 'Contains' })}</th></tr></thead><tbody>
  ${FUDGES.map((f) => `<tr><td>${L(f.name)}</td><td>${nomes(allergens(f.id, 'sem-crosta'))}</td></tr>`).join('')}</tbody></table></div>
  <div class="tbl"><table><thead><tr><th>${L({ pt: 'Crosta', en: 'Crust' })}</th><th>${L({ pt: 'Acrescenta', en: 'Adds' })}</th></tr></thead><tbody>
  ${CRUSTS.map((c) => { const extra = allergens('coco', c.id).filter((a) => a !== 'leite' || ['granulado', 'lascas'].includes(c.id)); return `<tr><td>${L(c.name)}</td><td>${nomes(extra)}</td></tr>`; }).join('')}</tbody></table></div>`;
}

const PAGINAS = { privacidade: () => L(PRIVACIDADE), cancelamento: () => L(CANCELAMENTO), alergenos: tabelaAlergenos };

export const render = (key) => () => `<section class="legal wrap page-pad">${PAGINAS[key]()}<p class="muted small">${L(ATUALIZADO)}</p></section>`;
export const mount = () => {};
