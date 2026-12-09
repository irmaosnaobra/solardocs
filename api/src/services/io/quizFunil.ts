// ───────────────────────────────────────────────────────────────────────────
// FUNIL DO QUIZ DA LP DO ELETROPOSTO — em que pergunta a pessoa desiste.
//
// Até 22/09/2026 o quiz de /io/eletroposto só falava com o Pixel da Meta, e a
// única coisa que se sabia era a ponta: ~15% das visitas viravam reunião, ficha
// ou cadastro. Desde então a página grava em lp_events (banco do SolarDoc), na
// mesma sessão da visita:
//   quiz_passo  a primeira vez que cada pergunta aparece
//   quiz_erro   o aviso que travou o Continuar
//   quiz_fim    onde a pessoa terminou
// Todos levam o CAMINHO naquele instante e a ordem do clique (pl + seq): o
// created_at é a ordem de CHEGADA no banco, e os envios correm em paralelo.
//
// "Parou aqui" não é evento, é conta: a última pergunta vista de quem não tem
// fim. Os ids das perguntas são os mesmos do array PASSOS da página; se um passo
// mudar de nome lá, ele some daqui sem erro nenhum — por isso o teste confere a
// lista contra o HTML.
// ───────────────────────────────────────────────────────────────────────────

/** O dia em que a página começou a gravar as perguntas. Antes disso o quiz não conta. */
export const MEDINDO_DESDE = '2026-09-22';
/**
 * O começo da campanha do eletroposto na Meta ("Eletroposto - ABO — 21/07/26").
 * É onde começa o "Desde o início" do painel: visita, reunião, cadastro e gasto
 * por conjunto existem desde lá; só "onde mais para no quiz" começa em 22/09.
 */
export const CAMPANHA_DESDE = '2026-07-21';

/** O texto de cada pergunta, como a pessoa vê. */
export const PERGUNTAS: Record<string, string> = {
  'p-porta':       'O que você é?',
  'p-cap-local':   'E o local, você já tem?',
  'p-inv-valor':   'Quanto você pensa em investir?',
  'p-horario':     'Escolha o melhor horário',
  'p-vsl':         'Assista antes de entrar na plataforma',
  'p-nome':        'Como podemos te chamar?',
  'p-cidade':      'Qual é a sua cidade?',
  'p-i-empresa':   'Qual é a sua empresa?',
  'p-i-atuacao':   'O que você faz hoje?',
  'p-i-exp':       'Já instalou carregador?',
  'p-i-interesse': 'Como quer trabalhar com eletroposto?',
  'p-i-equipe':    'Como é a sua equipe hoje?',
  'p-perfil':      'Qual é o seu perfil?',
  'p-ponto':       'Como está o seu ponto hoje?',
  'p-vagas':       'Quantas vagas estão disponíveis?',
  'p-modelo':      'Qual modelo te interessa?',
  'p-invest':      'Como pretende investir?',
  'p-valor':       'Qual valor você pretende investir?',
  'p-decisor':     'Quem decide o investimento?',
  'p-car-potencia':'Qual potência você precisa?',
  'p-car-qtd':     'Quantas unidades?',
  'p-car-uso':     'Para onde vai?',
  'p-car-local':   'Você já tem o local onde vai instalar?',
  'p-car-endereco':'Endereço do ponto',
  'p-car-software':'Vai precisar do software e do app?',
  'p-car-instala': 'Quem instala?',
  'p-car-prazo':   'Para quando?',
  'p-whatsapp':    'Para onde mandamos a confirmação? (WhatsApp)',
};

/** O mesmo, curto, para o eixo do gráfico (cabe no celular). */
export const CURTAS: Record<string, string> = {
  'p-porta': 'O que você é', 'p-cap-local': 'Tem local?', 'p-inv-valor': 'Quanto investe',
  'p-horario': 'Horário', 'p-vsl': 'Vídeo do parceiro', 'p-nome': 'Nome', 'p-cidade': 'Cidade',
  'p-i-empresa': 'Empresa', 'p-i-atuacao': 'O que faz hoje', 'p-i-exp': 'Já instalou?',
  'p-i-interesse': 'Como quer trabalhar', 'p-i-equipe': 'Equipe',
  'p-perfil': 'Perfil', 'p-ponto': 'Ponto e endereço', 'p-vagas': 'Vagas',
  'p-modelo': 'Modelo', 'p-invest': 'Como investe', 'p-valor': 'Quanto investe',
  'p-decisor': 'Quem decide',
  'p-car-potencia': 'Potência', 'p-car-qtd': 'Unidades', 'p-car-uso': 'Para onde vai',
  'p-car-software': 'Software', 'p-car-instala': 'Quem instala', 'p-car-prazo': 'Prazo',
  'p-car-local': 'Local', 'p-car-endereco': 'Endereço',
  'p-whatsapp': 'WhatsApp',
};

// 30/09/2026: `p-horario` saiu da frente e virou o ÚLTIMO passo da LP. A ordem
// daqui é a que desenha o gráfico, então ela tem que andar junto — e o teste NÃO
// pega isso: ele confere pertinência, não sequência.
const TRILHA_AGENDA = [
  'p-nome', 'p-cidade', 'p-perfil', 'p-ponto', 'p-vagas',
  'p-modelo', 'p-invest', 'p-valor', 'p-decisor', 'p-whatsapp', 'p-horario',
];

export interface Caminho { id: string; nome: string; passos: string[] }

/**
 * Os caminhos, na ordem em que a página mostra as perguntas. Vagas, "como
 * investe" e "quanto" não aparecem para todo mundo: quem pula uma delas vai
 * direto para a seguinte, e por isso o painel lê "parou aqui", não "chegou".
 */
export const CAMINHOS: Caminho[] = [
  // 13/10/2026: o investidor sem local (do piso pra cima) escolhe o horário depois do
  // cadastro, então `p-horario` fecha a trilha dele. 22/10/2026: no comércio o horário só
  // existe para quem marca (ponto sob controle, ou NOTA 1 com capital); NOTA 1 sem capital e o
  // curioso terminam no WhatsApp e seguem para o curso, sem ver o passo. O painel lê "parou
  // aqui" pela última pergunta vista, então a lista abaixo não muda para eles.
  { id: 'inicio',               nome: 'Não escolheu uma porta',               passos: ['p-porta'] },
  { id: 'comercio',             nome: 'Dono de comércio',                     passos: ['p-porta', ...TRILHA_AGENDA] },
  { id: 'investidor',           nome: 'Investidor (não disse se tem local)',  passos: ['p-porta', 'p-cap-local'] },
  { id: 'investidor_local',     nome: 'Investidor com local',                 passos: ['p-porta', 'p-cap-local', ...TRILHA_AGENDA] },
  { id: 'investidor_sem_local', nome: 'Investidor sem local',                 passos: ['p-porta', 'p-cap-local', 'p-inv-valor', 'p-nome', 'p-cidade', 'p-whatsapp', 'p-horario'] },
  // A quarta porta (24/09/2026). Ela NÃO passa pela trilha do ponto: quem já
  // escolheu o equipamento não responde perfil, ponto, modelo nem decisor.
  { id: 'carregador',           nome: 'Compra de carregador',                 passos: ['p-porta', 'p-nome', 'p-cidade', 'p-car-potencia', 'p-car-qtd', 'p-car-uso', 'p-car-local', 'p-car-endereco', 'p-car-software', 'p-car-instala', 'p-car-prazo', 'p-whatsapp', 'p-horario'] },
  { id: 'integrador',           nome: 'Integrador',                           passos: ['p-porta', 'p-nome', 'p-cidade', 'p-i-empresa', 'p-i-atuacao', 'p-i-exp', 'p-i-interesse', 'p-i-equipe', 'p-whatsapp', 'p-vsl'] },
];

export const DESTINOS: Record<string, string> = {
  reuniao:      'Reunião marcada',
  arrendamento: 'Arrendamento',
  investidor:   'Investidores',
  curioso:      'Curioso',
  parceiro:     'Parceiros (integrador)',
  curso:        'Curso /ponto-certo',
};

export interface EventoQuiz {
  session_id: string;
  event_type: string;
  event_data: Record<string, unknown> | null;
  created_at: string;
}
export interface VisitaQuiz {
  session_id: string | null;
  landing_url: string | null;
  utm_campaign?: string | null;
  /** Nos anúncios do eletroposto o utm_term é o ID do CONJUNTO ({{adset.id}}) e o
   *  utm_content é o do anúncio. Conferido na Meta em 22/09/2026. */
  utm_term?: string | null;
}

export interface PassoDoFunil {
  id: string;
  pergunta: string;
  curta: string;
  chegaram: number;
  pararam: number;
  erros: { msg: string; sessoes: number }[];
}
export interface CaminhoDoFunil {
  id: string;
  nome: string;
  sessoes: number;
  terminaram: number;
  destinos: Record<string, number>;
  passos: PassoDoFunil[];
}
export interface FunilQuiz {
  medindo_desde: string;
  visitas: number;
  abriram: number;
  escolheram_porta: number;
  terminaram: number;
  destinos: Record<string, number>;
  caminhos: CaminhoDoFunil[];
  campanhas: { campanha: string; visitas: number; abriram: number; terminaram: number; reunioes: number }[];
  /** O mesmo funil, resumido por conjunto de anúncios (sem o filtro de conjunto). */
  conjuntos: QuizDoConjunto[];
  /** Quando o funil de cima foi filtrado por um conjunto, qual. */
  conjunto: string | null;
}
export interface QuizDoConjunto {
  id: string;
  visitas: number;
  abriram: number;
  terminaram: number;
  pior: { passo: string; pergunta: string; pararam: number } | null;
}

/** Visita sem utm_term: orgânico, link direto ou anúncio sem o parâmetro. */
export const SEM_CONJUNTO = '(sem)';

// ── QUAL QUIZ (07/10/2026) ───────────────────────────────────────────────────
// A conta é a mesma para o quiz do eletroposto e o do solar; muda o que é de
// cada página: o `lp` dos eventos, as perguntas, os caminhos, os destinos e qual
// URL é visita da LP. O padrão continua sendo o eletroposto, que já existia.
export interface ConfigFunil {
  lp: string;
  /** Evento sem `lp` conta? (o eletroposto gravou sem `lp` nos primeiros dias) */
  aceitaSemLp: boolean;
  medindoDesde: string;
  perguntas: Record<string, string>;
  curtas: Record<string, string>;
  caminhos: Caminho[];
  /** Destinos que são horário marcado (a coluna "reuniões" das campanhas). */
  marcaram: string[];
  ehVisita: (url: string | null) => boolean;
}

/** O quiz da /io/solar. Os ids são os do array PASSOS da página. */
export const MEDINDO_DESDE_SOLAR = '2026-10-08';
export const PERGUNTAS_SOLAR: Record<string, string> = {
  tipo: 'Onde você quer instalar energia solar?',
  conta: 'Quanto vem a sua conta de luz por mês?',
  aumento: 'Vai aumentar o consumo de energia nos próximos anos?',
  cidade: 'Em qual cidade fica o imóvel?',
  grupoa: 'A conta tem "Demanda contratada"?',
  telhado: 'Como é o telhado?',
  sombra: 'O telhado pega sol o dia todo?',
  imovel: 'O imóvel é seu?',
  dor: 'O que mais pesa na sua conta de luz hoje?',
  tempo: 'Há quanto tempo você pensa em energia solar?',
  travou: 'O que te fez esperar até agora?',
  desejo: 'Se a conta caísse para quase nada, o que você faria com esse dinheiro?',
  criterio: 'O que é mais importante na hora de escolher a empresa?',
  urgencia: 'Quando você quer começar a economizar?',
  pagamento: 'Como você prefere pagar?',
  decisor: 'Quem decide a compra?',
  concorrente: 'Já pediu orçamento de energia solar?',
  nome: 'Seu diagnóstico está pronto. Como você se chama?',
  whatsapp: 'Qual o seu WhatsApp?',
  resultado: 'Diagnóstico na tela',
  horarios: 'Escolha o horário',
};
export const CURTAS_SOLAR: Record<string, string> = {
  tipo: 'Onde', conta: 'Conta de luz', cidade: 'Cidade', grupoa: 'Alta tensão', telhado: 'Telhado', sombra: 'Sombra',
  imovel: 'Imóvel é seu?', aumento: 'Consumo futuro', dor: 'O que pesa', tempo: 'Há quanto tempo', travou: 'O que travou',
  desejo: 'O que faria', criterio: 'Mais importante', urgencia: 'Quando quer', pagamento: 'Pagamento', decisor: 'Quem decide',
  concorrente: 'Já tem orçamento', nome: 'Nome', whatsapp: 'WhatsApp', resultado: 'Viu o diagnóstico', horarios: 'Horários',
};
// Os ids saem da ordem da página (24/10/2026; `aumento` logo depois da conta desde 23/11/2026, porque decide o descarte de
// conta abaixo de R$ 400). `grupoa` e `travou` são condicionais: quem não vê a pergunta não passa por ela.
const BASE_SOLAR = ['tipo', 'conta', 'aumento', 'cidade', 'grupoa', 'telhado', 'sombra', 'imovel', 'dor', 'tempo', 'travou', 'desejo',
  'criterio', 'urgencia', 'pagamento', 'decisor', 'concorrente', 'nome', 'whatsapp'];
const COM_RESULTADO = [...BASE_SOLAR, 'resultado', 'horarios'];
/** O caminho da página é 'inicio' antes da conta (a 1ª pergunta agora é o tipo), 'respondendo' até o servidor decidir no passo
 *  do WhatsApp, e o caminho decidido depois. Desde 24/10/2026 só existem ligação (Nilce) e curioso: visita e vídeo saíram do quiz. */
export const CAMINHOS_SOLAR: Caminho[] = [
  { id: 'inicio', nome: 'Não respondeu a conta', passos: ['tipo', 'conta'] },
  { id: 'respondendo', nome: 'Parou antes do WhatsApp', passos: BASE_SOLAR },
  { id: 'ligacao', nome: 'Ligação da Nilce (ela recebe todos os leads novos de solar)', passos: COM_RESULTADO },
  { id: 'curioso', nome: 'Curioso (abaixo de 40 pontos, sem o botão "agora")', passos: COM_RESULTADO },
];
export const DESTINOS_SOLAR: Record<string, string> = {
  agora: 'Atendimento agora', ligacao: 'Ligação marcada', curioso: 'Curioso (lista)',
  ja_marcado: 'Já tinha horário', sem_vitrine: 'Sem horário, a equipe chama', parceiro: 'Integrador (SolarDoc)',
  // Do quiz anterior a 24/10/2026 (ficam para o histórico do painel).
  vistoria: 'Visita marcada', video: 'Atendimento marcado', nao_confirmou: 'Não confirmou presença',
};
export function ehVisitaDaLpSolar(url: string | null): boolean {
  const u = String(url || '');
  return /\/io\/solar(?:[/?#]|$)/.test(u) && !/\/io\/solar\/simulador/.test(u);
}

/** A visita é da LP (quiz ou página inteira), não das páginas-filhas. */
export function ehVisitaDaLp(url: string | null): boolean {
  const u = String(url || '');
  return /\/io\/eletroposto(?:[/?#]|$)/.test(u) && !/\/io\/eletroposto\/(parceria|material)/.test(u);
}

export const CONFIG_ELETROPOSTO: ConfigFunil = {
  lp: 'eletroposto', aceitaSemLp: true, medindoDesde: MEDINDO_DESDE,
  perguntas: PERGUNTAS, curtas: CURTAS, caminhos: CAMINHOS, marcaram: ['reuniao'], ehVisita: ehVisitaDaLp,
};
export const CONFIG_SOLAR: ConfigFunil = {
  lp: 'solar', aceitaSemLp: false, medindoDesde: MEDINDO_DESDE_SOLAR,
  perguntas: PERGUNTAS_SOLAR, curtas: CURTAS_SOLAR, caminhos: CAMINHOS_SOLAR,
  marcaram: ['agora', 'ligacao', 'vistoria', 'video'], ehVisita: ehVisitaDaLpSolar,
};

// ── O QUIZ DO SOLARDOC (/diagnostico, 24/10/2026) ─────────────────────────────
// Mesma conta, outra configuração. Os ids são os da página (`PASSOS` do protótipo):
// as 35 perguntas, a capa, o resultado (fica entre `followup` e `documentos`) e os
// dois passos do portão. As telas de pausa (i1, e1, i2, i3, e2) e as 4 perguntas
// que saíram (clientes, meta_vendas, imagem, prioridade) não são passos: o dado
// antigo fica no banco e este mapa não as lista. `pagamento` aparece para todos
// desde 14/11/2026. Quem comprou não passa por agenda:
// a coluna "reuniões" conta quem foi para o cartão ou para o Pix.
export const MEDINDO_DESDE_SOLARDOC = '2026-10-24';
export const PERGUNTAS_SOLARDOC: Record<string, string> = {
  capa: 'Quanto a sua proposta solar está te custando?',
  papel: 'Qual é o seu papel na venda de energia solar?',
  empresa: 'Como se chama a sua empresa?',
  cnpj: 'A sua empresa tem CNPJ?',
  uf: 'Em que estado fica a sua empresa?',
  cidade: 'Qual é a sua cidade?',
  propostas_mes: 'Quantas propostas você faz por mês?',
  vendas_mes: 'Quantas dessas viram venda por mês?',
  ticket: 'Quanto vale, em média, um sistema que você vende?',
  como_faz_hoje: 'Como você monta suas propostas hoje?',
  gasto_ferramenta: 'Quanto você gasta por mês com ferramenta para fazer proposta?',
  tempo_por_proposta: 'Quanto tempo leva para montar uma proposta completa?',
  quando_monta: 'Quando você costuma montar as propostas?',
  demora_envio: 'Depois da visita, em quanto tempo o cliente recebe a proposta?',
  perdeu_venda: 'Você já perdeu venda para alguém que mandou a proposta antes?',
  cliente_entende: 'Quando o cliente lê a sua proposta, ele entende quanto vai economizar?',
  erro_proposta: 'Já saiu proposta com erro de valor, de nome ou de formatação?',
  papelada: 'E a papelada depois do sim, como contrato, procuração e recibo?',
  tempo_livre: 'Se você ganhasse tempo na semana, o que faria com ele?',
  fechar_primeira: 'O que ajudaria você a fechar já na primeira reunião?',
  frase: 'Você se identifica com esta frase?',
  tem_marca: 'A sua proposta sai com a sua logo e as cores da empresa?',
  mostra_economia: 'Ela mostra a economia mês a mês e em quanto tempo o sistema se paga?',
  economia_25: 'Ela mostra quanto o cliente economiza em 25 anos?',
  financiamento: 'Ela mostra as parcelas do financiamento?',
  usa_conta: 'Como os dados da conta de luz entram na proposta?',
  contrato_pronto: 'Você leva o contrato pronto para assinar na primeira reunião?',
  modelos: 'Você tem um modelo de proposta para cada tipo de cliente?',
  followup: 'Depois de mandar a proposta, você chama o cliente de novo?',
  resultado: 'Seu diagnóstico (resultado)',
  documentos: 'Quais documentos você quer prontos desde o primeiro dia?',
  modelo: 'Qual estilo de proposta combina com o seu cliente?',
  logo: 'Você já tem a logo da empresa em arquivo?',
  decisor: 'Quem decide a compra de uma ferramenta na sua empresa?',
  objecao: 'O que poderia te impedir de começar hoje?',
  pagamento: 'Como você prefere pagar?',
  quando_comecar: 'Quando você quer mandar a primeira proposta pelo SolarDoc?',
  nome: 'Seu plano está pronto. Como você se chama?',
  whatsapp: 'Qual é o seu WhatsApp?',
};
export const CURTAS_SOLARDOC: Record<string, string> = {
  capa: 'Capa', papel: 'Papel', empresa: 'Empresa', cnpj: 'CNPJ', uf: 'Estado', cidade: 'Cidade',
  propostas_mes: 'Propostas por mês', vendas_mes: 'Vendas por mês', ticket: 'Ticket', como_faz_hoje: 'Como faz hoje',
  gasto_ferramenta: 'Gasto com ferramenta', tempo_por_proposta: 'Tempo por proposta', quando_monta: 'Quando monta',
  demora_envio: 'Demora para enviar', perdeu_venda: 'Perdeu venda', cliente_entende: 'Cliente entende', erro_proposta: 'Erro na proposta',
  papelada: 'Papelada', tempo_livre: 'Tempo livre',
  fechar_primeira: 'Fechar na 1ª reunião', frase: 'Frase', tem_marca: 'Tem marca', mostra_economia: 'Mostra economia',
  economia_25: 'Economia em 25 anos', financiamento: 'Financiamento', usa_conta: 'Conta de luz', contrato_pronto: 'Contrato pronto',
  modelos: 'Modelos', followup: 'Follow-up', resultado: 'Resultado', documentos: 'Documentos', modelo: 'Estilo', logo: 'Logo',
  decisor: 'Quem decide', objecao: 'Objeção', pagamento: 'Pagamento', quando_comecar: 'Quando começar', nome: 'Nome', whatsapp: 'WhatsApp',
};
/** Um caminho só: a página não ramifica por perfil. */
export const CAMINHOS_SOLARDOC: Caminho[] = [
  { id: 'principal', nome: 'Diagnóstico da proposta', passos: Object.keys(PERGUNTAS_SOLARDOC) },
];
export const DESTINOS_SOLARDOC: Record<string, string> = {
  cartao: 'Assinar com cartão', pix: 'Assinar no Pix', pix_codigo: 'Pagar no Pix (código)', pix_auto: 'Assinar no Pix automático', duvida: 'Tirar dúvida no WhatsApp',
  equipe: 'Falar com a equipe', carla: 'Falar com a Carla (sem CNPJ ainda)', socio: 'Copiar resumo para quem decide',
  plano: 'Deixou o WhatsApp e viu o plano',
};
/** A visita é a página do diagnóstico, não qualquer caminho que comece parecido. */
export function ehVisitaDaLpSolardoc(url: string | null): boolean {
  return /\/diagnostico(?:[/?#]|$)/.test(String(url || ''));
}
export const CONFIG_SOLARDOC: ConfigFunil = {
  lp: 'solardoc', aceitaSemLp: false, medindoDesde: MEDINDO_DESDE_SOLARDOC,
  perguntas: PERGUNTAS_SOLARDOC, curtas: CURTAS_SOLARDOC, caminhos: CAMINHOS_SOLARDOC,
  marcaram: ['cartao', 'pix', 'pix_codigo', 'pix_auto'], ehVisita: ehVisitaDaLpSolardoc,
};

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
const txt = (v: unknown): string => (typeof v === 'string' ? v : '');

interface Sessao {
  caminho: string;
  ordemCaminho: number[];
  ultimoPasso: string;
  ordemPasso: number[];
  passos: Set<string>;
  fim: string;
  erros: Map<string, Set<string>>;
}

/** Ordem do clique: carregamento da página, depois o contador dentro dele. */
function ordemDe(e: EventoQuiz): number[] {
  const d = e.event_data || {};
  return [num(d.pl) || Date.parse(e.created_at) || 0, num(d.seq)];
}
const depois = (a: number[], b: number[]) => a[0] > b[0] || (a[0] === b[0] && a[1] >= b[1]);

/**
 * A conta inteira. Pura: recebe o que o banco devolveu e não lê nada.
 * Com `conjunto`, o funil de cima (ponta, caminhos, campanhas) fica só com as
 * sessões daquele conjunto; o resumo `conjuntos` continua com todos.
 */
export function montarFunil(eventos: EventoQuiz[], visitas: VisitaQuiz[], opcoes: { conjunto?: string | null; config?: ConfigFunil } = {}): FunilQuiz {
  const cfg = opcoes.config || CONFIG_ELETROPOSTO;
  const sessoes = new Map<string, Sessao>();
  const pegar = (id: string): Sessao => {
    let s = sessoes.get(id);
    if (!s) {
      s = { caminho: 'inicio', ordemCaminho: [-1, -1], ultimoPasso: '', ordemPasso: [-1, -1],
            passos: new Set(), fim: '', erros: new Map() };
      sessoes.set(id, s);
    }
    return s;
  };

  for (const e of eventos) {
    if (!e.session_id) continue;
    const d = e.event_data || {};
    if (txt(d.lp) ? txt(d.lp) !== cfg.lp : !cfg.aceitaSemLp) continue;
    const s = pegar(e.session_id);
    const ordem = ordemDe(e);
    const caminho = txt(d.caminho);
    if (caminho && depois(ordem, s.ordemCaminho)) { s.caminho = caminho; s.ordemCaminho = ordem; }

    if (e.event_type === 'quiz_passo') {
      const passo = txt(d.passo);
      if (!passo) continue;
      s.passos.add(passo);
      if (depois(ordem, s.ordemPasso)) { s.ultimoPasso = passo; s.ordemPasso = ordem; }
    } else if (e.event_type === 'quiz_erro') {
      const passo = txt(d.passo);
      const msg = txt(d.msg);
      if (!passo || !msg) continue;
      if (!s.erros.has(passo)) s.erros.set(passo, new Set());
      s.erros.get(passo)!.add(msg);
    } else if (e.event_type === 'quiz_fim') {
      const destino = txt(d.destino);
      if (destino) s.fim = destino;
    }
  }

  // A visita de cada sessão: campanha e conjunto (a primeira linha que tiver
  // UTM ganha de uma sem). Sem visita medida a sessão fica fora do recorte por
  // conjunto, mas continua no funil quando não há filtro.
  const campanhaDa = new Map<string, string>();
  const conjuntoDa = new Map<string, string>();
  for (const v of visitas) {
    if (!v.session_id || !cfg.ehVisita(v.landing_url)) continue;
    const id = v.session_id;
    if (!campanhaDa.has(id) || (!campanhaDa.get(id) && v.utm_campaign)) campanhaDa.set(id, v.utm_campaign || '');
    const conj = txt(v.utm_term).trim();
    if (!conjuntoDa.has(id) || (conjuntoDa.get(id) === SEM_CONJUNTO && conj)) conjuntoDa.set(id, conj || SEM_CONJUNTO);
  }

  // Só conta como "abriu" quem viu alguma pergunta. Sessão que só mandou erro
  // ou fim (página velha em cache, por exemplo) não entra no funil.
  const filtro = opcoes.conjunto || null;
  const noRecorte = (id: string) => !filtro || conjuntoDa.get(id) === filtro;
  const noQuiz = [...sessoes.entries()].filter(([id, s]) => s.passos.size > 0 && noRecorte(id));

  const destinos: Record<string, number> = {};
  for (const [, s] of noQuiz) if (s.fim) destinos[s.fim] = (destinos[s.fim] || 0) + 1;

  const caminhos: CaminhoDoFunil[] = cfg.caminhos.map((c) => {
    const delas = noQuiz.filter(([, s]) => s.caminho === c.id).map(([, s]) => s);
    const dest: Record<string, number> = {};
    for (const s of delas) if (s.fim) dest[s.fim] = (dest[s.fim] || 0) + 1;
    return {
      id: c.id,
      nome: c.nome,
      sessoes: delas.length,
      terminaram: delas.filter((s) => s.fim).length,
      destinos: dest,
      passos: c.passos.map((p) => {
        const erros = new Map<string, number>();
        for (const s of delas) for (const m of s.erros.get(p) || []) erros.set(m, (erros.get(m) || 0) + 1);
        return {
          id: p,
          pergunta: cfg.perguntas[p] || p,
          curta: cfg.curtas[p] || p,
          chegaram: delas.filter((s) => s.passos.has(p)).length,
          pararam: delas.filter((s) => !s.fim && s.ultimoPasso === p).length,
          erros: [...erros.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([msg, n]) => ({ msg, sessoes: n })),
        };
      }),
    };
  });

  const porCampanha = new Map<string, { visitas: number; abriram: number; terminaram: number; reunioes: number }>();
  for (const [id, camp] of campanhaDa) {
    if (!noRecorte(id)) continue;
    const k = camp || '(sem campanha)';
    const linha = porCampanha.get(k) || { visitas: 0, abriram: 0, terminaram: 0, reunioes: 0 };
    linha.visitas++;
    const s = sessoes.get(id);
    if (s && s.passos.size > 0) {
      linha.abriram++;
      if (s.fim) linha.terminaram++;
      if (cfg.marcaram.includes(s.fim)) linha.reunioes++;
    }
    porCampanha.set(k, linha);
  }

  // Resumo por conjunto, sempre com todos: é a tabela que escolhe o filtro.
  const porConjunto = new Map<string, { visitas: number; abriram: number; terminaram: number; parados: Map<string, number> }>();
  for (const [id, conj] of conjuntoDa) {
    const l = porConjunto.get(conj) || { visitas: 0, abriram: 0, terminaram: 0, parados: new Map<string, number>() };
    l.visitas++;
    const s = sessoes.get(id);
    if (s && s.passos.size > 0) {
      l.abriram++;
      if (s.fim) l.terminaram++;
      else if (s.ultimoPasso) l.parados.set(s.ultimoPasso, (l.parados.get(s.ultimoPasso) || 0) + 1);
    }
    porConjunto.set(conj, l);
  }
  const conjuntos: QuizDoConjunto[] = [...porConjunto.entries()].map(([id, l]) => {
    const topo = [...l.parados.entries()].sort((a, b) => b[1] - a[1])[0];
    return {
      id, visitas: l.visitas, abriram: l.abriram, terminaram: l.terminaram,
      pior: topo ? { passo: topo[0], pergunta: cfg.perguntas[topo[0]] || topo[0], pararam: topo[1] } : null,
    };
  }).sort((a, b) => b.visitas - a.visitas);

  return {
    medindo_desde: cfg.medindoDesde,
    visitas: [...campanhaDa.keys()].filter(noRecorte).length,
    abriram: noQuiz.length,
    escolheram_porta: noQuiz.filter(([, s]) => s.caminho !== 'inicio').length,
    terminaram: noQuiz.filter(([, s]) => s.fim).length,
    destinos,
    caminhos,
    campanhas: [...porCampanha.entries()]
      .map(([campanha, l]) => ({ campanha, ...l }))
      .sort((a, b) => b.visitas - a.visitas)
      .slice(0, 12),
    conjuntos,
    conjunto: filtro,
  };
}

// ── POR CONJUNTO DE ANÚNCIOS ─────────────────────────────────────────────────
// A pergunta que decide verba: qual conjunto traz reunião, e reunião que vira
// negócio. O utm_term é gravado em tudo desde julho (visita, reunião, ficha e
// cadastro), então este bloco NÃO depende da medição do quiz: resultado e gasto
// valem para qualquer período. Só a coluna "onde mais para" começa em 22/09.

/** Como o status da reunião, depois que ela aconteceu, se lê aqui. */
// COTISTA e INTEGRADOR entram em 01/10/2026: os dois COMPRAM, então são negócio
// como os outros. `arrendamento` continua fora porque tem contador próprio
// (`l.arrendamento`) logo abaixo — lá a casa é que investe.
export const STATUS_NEGOCIO = ['fez_orcamento', 'proposta_apresentada', 'chave_na_mao',
  'meio_a_meio', 'carregador', 'cotista', 'integrador'];
export const STATUS_PERDIDA = ['sem_interesse', 'nao_atendeu', 'cancelado', 'perdido', 'fechou_concorrente'];

export interface ResultadoLead {
  conjunto: string | null;
  tipo: 'reuniao' | 'investidor' | 'ponto' | 'parceiro' | 'ficha';
  status?: string | null;
}
export interface MetaConjunto { id: string; nome: string; status: string; gasto: number | null }
export interface LinhaConjunto {
  id: string;
  nome: string;
  status: string;
  gasto: number | null;
  visitas: number;
  abriram_quiz: number;
  reunioes: number;
  investidores: number;
  pontos: number;
  parceiros: number;
  fichas: number;
  custo_reuniao: number | null;
  /** gasto ÷ (reuniões + investidores + pontos). A mesma pessoa pode contar em
   *  mais de uma coluna (ponto que também teve reunião), então não é "por pessoa". */
  custo_resultado: number | null;
  negocio: number;
  arrendamento: number;
  perdidas: number;
  pior: QuizDoConjunto['pior'];
}

/**
 * Junta as três fontes por conjunto. Gasto `null` quer dizer "a Meta não
 * respondeu" e vira travessão na tela; zero é zero de verdade.
 */
export function montarConjuntos(
  quiz: QuizDoConjunto[],
  resultados: ResultadoLead[],
  meta: Map<string, MetaConjunto>,
): LinhaConjunto[] {
  const linhas = new Map<string, LinhaConjunto>();
  const pegar = (id: string): LinhaConjunto => {
    let l = linhas.get(id);
    if (!l) {
      const m = meta.get(id);
      l = {
        id, nome: m?.nome || (id === SEM_CONJUNTO ? 'Sem conjunto (orgânico ou link direto)' : id),
        status: m?.status || '', gasto: m ? m.gasto : (id === SEM_CONJUNTO ? 0 : null),
        visitas: 0, abriram_quiz: 0, reunioes: 0, investidores: 0, pontos: 0, parceiros: 0, fichas: 0,
        custo_reuniao: null, custo_resultado: null, negocio: 0, arrendamento: 0, perdidas: 0, pior: null,
      };
      linhas.set(id, l);
    }
    return l;
  };
  for (const q of quiz) {
    const l = pegar(q.id);
    l.visitas = q.visitas; l.abriram_quiz = q.abriram; l.pior = q.pior;
  }
  for (const r of resultados) {
    const l = pegar(txt(r.conjunto).trim() || SEM_CONJUNTO);
    if (r.tipo === 'reuniao') {
      l.reunioes++;
      const st = txt(r.status);
      if (STATUS_NEGOCIO.includes(st)) l.negocio++;
      else if (st === 'arrendamento') l.arrendamento++;
      else if (STATUS_PERDIDA.includes(st)) l.perdidas++;
    } else if (r.tipo === 'investidor') l.investidores++;
    else if (r.tipo === 'ponto') l.pontos++;
    else if (r.tipo === 'parceiro') l.parceiros++;
    else l.fichas++;
  }
  // conjunto que gastou e não trouxe nada também aparece: é o que mais importa ver
  for (const m of meta.values()) if ((m.gasto || 0) > 0) pegar(m.id);

  const div = (g: number | null, n: number) => (g !== null && n > 0 ? Math.round((g / n) * 100) / 100 : null);
  return [...linhas.values()]
    .map((l) => ({
      ...l,
      // A linha "Sem conjunto" (bio, DM, link direto) não tem gasto de Meta: o 0 dela é "não se sabe", não "de graça". Sem custo (null), para o
      // painel mostrar "—" e nunca eleger R$ 0,00 como o conjunto mais barato.
      custo_reuniao: l.id === SEM_CONJUNTO ? null : div(l.gasto, l.reunioes),
      custo_resultado: l.id === SEM_CONJUNTO ? null : div(l.gasto, l.reunioes + l.investidores + l.pontos),
    }))
    .sort((a, b) => (b.gasto || 0) - (a.gasto || 0) || b.visitas - a.visitas);
}

/** Começo do período, no fuso de São Paulo quando o período é de calendário. */
export function inicioDoPeriodo(periodo: string, agora: number = Date.now()): string {
  const SP = -3 * 3600_000;
  const hojeSP = new Date(Math.floor((agora + SP) / 86400_000) * 86400_000 - SP);
  if (periodo === 'hoje') return hojeSP.toISOString();
  if (periodo === 'ontem') return new Date(hojeSP.getTime() - 86400_000).toISOString();
  if (periodo === '30dias') return new Date(agora - 30 * 86400_000).toISOString();
  if (periodo === 'maximo') return `${CAMPANHA_DESDE}T00:00:00-03:00`;
  return new Date(agora - 7 * 86400_000).toISOString();
}

/** Fim do período: só "ontem" tem fim antes de agora. */
export function fimDoPeriodo(periodo: string, agora: number = Date.now()): string | null {
  if (periodo !== 'ontem') return null;
  return inicioDoPeriodo('hoje', agora);
}
