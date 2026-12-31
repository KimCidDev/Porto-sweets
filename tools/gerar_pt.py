"""Gera /pt/index.html a partir do index.html (mesmo app, cabeçalho e conteúdo inicial em português).
Rodado automaticamente no fim do tools/versionar.py. Não edite pt/index.html à mão."""
import os, re, json
os.chdir(os.path.dirname(os.path.abspath(__file__)) + '/..')
s = open('index.html', encoding='utf-8').read()

TITULO = 'Porto Sweets — Brigadeiros brasileiros em Calgary'
DESC = 'Brigadeiros brasileiros feitos à mão sob encomenda em Calgary. Escolha entre 10 recheios e 15 crostas e monte sua caixa de 9, 24, 50 ou 100. Peça com 48 horas de antecedência.'
OG = 'Escolha o recheio, escolha a crosta e monte o seu. Brigadeiros enrolados à mão, sob encomenda, em Calgary.'

def meta(attr, chave, valor):
    global s
    s = re.sub(rf'(<meta {attr}="{re.escape(chave)}" content=")[^"]*(")', lambda m: m.group(1) + valor + m.group(2), s)

s = s.replace('<html lang="en">', '<html lang="pt-BR">', 1)
s = re.sub(r'<title>.*?</title>', f'<title>{TITULO}</title>', s, count=1)
meta('name', 'description', DESC)
meta('property', 'og:title', TITULO); meta('name', 'twitter:title', TITULO)
meta('property', 'og:description', OG); meta('name', 'twitter:description', OG)
meta('property', 'og:url', 'https://portosweets.ca/pt/')
meta('property', 'og:locale', 'pt_BR'); meta('property', 'og:locale:alternate', 'en_CA')
s = s.replace('<link rel="canonical" href="https://portosweets.ca/">', '<link rel="canonical" href="https://portosweets.ca/pt/">')
# base na raiz: os caminhos relativos (css, js, imagens, importmap) continuam apontando para o site principal
s = s.replace('<meta name="viewport"', '<base href="/">\n  <meta name="viewport"', 1)
# quem abre /pt/ escolheu português: o app abre nesse idioma
s = s.replace('<script type="module" src="js/app.js', '<script>try{localStorage.setItem("ps_lang","pt")}catch(e){}</script>\n  <script type="module" src="js/app.js', 1)
s = s.replace('<p>Mixing the flavours…</p>', '<p>Misturando os sabores…</p>')

# nomes do cardápio lidos do js/data.js (mesma fonte do site e do pedido)
_d = open('js/data.js', encoding='utf-8').read()
_nomes = [n for n in re.findall(r"name: \{ pt: '([^']+)', en:", _d)]
R, C = _nomes[:10], [n for n in _nomes[10:26] if n != 'Sem crosta']
estatico = f'''<article class="seo-static">
      <h1>Porto Sweets — brigadeiros brasileiros em Calgary</h1>
      <p>Brigadeiro é o doce brasileiro feito com leite condensado, manteiga e sabor, cozido no ponto, esfriado e enrolado à mão. A Porto Sweets foi criada por dois amigos de Porto Alegre que hoje moram em Calgary, Alberta. Todo brigadeiro é enrolado à mão e feito sob encomenda.</p>
      <h2>Monte o seu: 10 recheios × 16 opções de crosta</h2>
      <p>Escolha o recheio, escolha a crosta e monte a sua caixa. São 15 crostas e mais a opção sem crosta: 160 combinações.</p>
      <p><strong>Recheios:</strong> {", ".join(R)}.</p>
      <p><strong>Crostas (15):</strong> {", ".join(C)}.</p>
      <p><strong>Sem crosta:</strong> qualquer recheio também pode sair sem crosta.</p>
      <h2>Caixas e preços (CAD)</h2>
      <ul>
        <li>Caixa com 9 brigadeiros: CAD 32</li>
        <li>Caixa com 24 brigadeiros: CAD 78</li>
        <li>Caixa com 50 brigadeiros: CAD 150</li>
        <li>Caixa com 100 brigadeiros: CAD 280</li>
      </ul>
      <h2>Pedido, entrega e retirada</h2>
      <ul>
        <li>Peça com pelo menos 48 horas de antecedência.</li>
        <li>Área atendida: Calgary, Alberta, Canadá.</li>
        <li>Entrega agendada em Calgary: CAD 15. Grátis em pedidos acima de CAD 300.</li>
        <li>Retirada grátis: o local é enviado junto com a confirmação do pedido.</li>
      </ul>
      <h2>Perguntas frequentes</h2>
      <h3>O que é brigadeiro?</h3>
      <p>Um doce brasileiro feito cozinhando leite condensado com manteiga e sabor, que depois esfria e é enrolado à mão em bolinhas com cobertura. É o doce clássico das festas de aniversário no Brasil.</p>
      <h3>Com quanto tempo de antecedência preciso pedir?</h3>
      <p>Pelo menos 48 horas. Você escolhe a data e a janela de horário da entrega ou retirada no checkout.</p>
      <h3>Vocês entregam em Calgary?</h3>
      <p>Sim. A entrega agendada em qualquer ponto de Calgary custa CAD 15 e é grátis em pedidos acima de CAD 300. A retirada é grátis; o local vai junto com a confirmação do pedido.</p>
      <h3>Posso escolher os sabores?</h3>
      <p>Sim. Combine qualquer um dos 10 recheios com qualquer uma das 15 crostas, ou sem crosta, e misture quantas combinações quiser na mesma caixa. Também há caixas prontas da casa.</p>
      <h3>Os brigadeiros têm alérgenos?</h3>
      <p>Todos os recheios têm leite, e a maioria tem soja. Algumas crostas têm castanhas ou amendoim. Tudo é feito na mesma cozinha, então qualquer item pode conter traços de castanhas. O site mostra os alérgenos de cada combinação.</p>
      <h3>Como pago?</h3>
      <p>Online, com cartão, no checkout, pelo Stripe. A produção começa quando o pagamento é confirmado.</p>
      <h2>Contato</h2>
      <p>E-mail: <a href="mailto:hello@portosweets.ca">hello@portosweets.ca</a> · Instagram: <a href="https://www.instagram.com/porto.sweets/">@porto.sweets</a></p>
      <p lang="en"><a href="/">In English</a>: Brazilian brigadeiros hand-rolled and made to order in Calgary.</p>
    </article>'''
s = re.sub(r'<article class="seo-static">.*?</article>', lambda m: estatico, s, count=1, flags=re.S)

# JSON-LD: página em português
m = re.search(r'(<script type="application/ld\+json">)(.*?)(</script>)', s, re.S)
ld = json.loads(m.group(2))
ld['@graph'][0]['inLanguage'] = ['pt-BR', 'en-CA']
ld['@graph'][1]['description'] = 'Brigadeiros brasileiros feitos sob encomenda em Calgary. O cliente escolhe recheio e crosta e monta a própria combinação.'
for pr in [x for x in ld['@graph'] if x.get('@type') == 'Product']:
    n = pr['@id'].rsplit('-', 1)[1]
    pr['name'] = f'Caixa com {n} brigadeiros'
    pr['description'] = f'{n} brigadeiros brasileiros enrolados à mão, feitos sob encomenda em Calgary. Misture como quiser 10 recheios e 15 crostas, ou sem crosta.'
    pr['offers']['url'] = 'https://portosweets.ca/pt/'
s = s[:m.start(2)] + '\n' + json.dumps(ld, ensure_ascii=False, indent=1) + '\n  ' + s[m.end(2):]
os.makedirs('pt', exist_ok=True)
open('pt/index.html', 'w', encoding='utf-8').write(s)
print('pt/index.html gerado')
