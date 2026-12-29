/**
 * PACOTE DE FERRAMENTAS: as regras da tela, sem React e sem rede (dá para conferir lendo).
 *
 * Preço, soma, lista e degrau vêm SEMPRE da api (`/produtos/pacote`). Aqui só se decide o que mostrar com a resposta.
 * Na dúvida (resposta fora do formato, rede caída, 503), vale DESLIGADO: a tela fica como era antes do pacote.
 *
 * As chamadas e o estado compartilhado moram em ./usePacote; os textos, em ./pacoteTextos.
 */

export const GRAUS = ['up', 'down1', 'down2'] as const;
export type Grau = (typeof GRAUS)[number];
export type OrigemPacote = 'card' | 'cadeado' | 'loja' | 'pagina' | 'offgrid';

export interface ItemDoPacote {
  id: string;
  nome: string;
  /** Preço avulso, em reais. */
  preco: number;
  /** A pessoa já usa esta ferramenta pagando por mês. */
  porMes: boolean;
}

export interface OfertaPacote {
  grau: Grau;
  preco: number;
  soma: number;
  falta: ItemDoPacote[];
  /** Só o último degrau: ele não volta. */
  ultima: boolean;
}

export type MotivoPacote =
  | 'nao_assinante' | 'ja_tem_pacote' | 'tem_todas' | 'falta_pouco'
  | 'adicional_no_pix_do_plano' | 'preco_nao_compensa' | 'indisponivel';

export interface EstadoPacote {
  /** A chave vale para esta conta. Falso = nada do pacote aparece. */
  ligado: boolean;
  /** Já comprou o pacote (o acesso depende de a assinatura estar ativa). */
  jaTem: boolean;
  /** A da prateleira: sempre o `up`. */
  oferta: OfertaPacote | null;
  motivo: MotivoPacote | null;
  /** O servidor liberou o card da entrada. Enquanto o guia (empresa e app) vem antes, chega falso. */
  mostrarCard: boolean;
  /** Só com `jaTem`: as ferramentas abrem agora? Conta suspensa = false. Ausente = a api não disse. */
  assinaturaAtiva?: boolean;
}

export const PACOTE_DESLIGADO: EstadoPacote = { ligado: false, jaTem: false, oferta: null, motivo: null, mostrarCard: false };

/* ── Ler a resposta com desconfiança ── */

const positivo = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
export const ehGrau = (v: unknown): v is Grau => (GRAUS as readonly unknown[]).includes(v);

export function lerOferta(v: unknown): OfertaPacote | null {
  const o = v as Partial<OfertaPacote> | null | undefined;
  if (!o || !ehGrau(o.grau) || !positivo(o.preco) || !positivo(o.soma) || !Array.isArray(o.falta)) return null;
  const falta = o.falta
    .filter((i) => !!i && typeof i.id === 'string' && typeof i.nome === 'string' && positivo(i.preco))
    .map((i) => ({ id: i.id, nome: i.nome, preco: i.preco, porMes: i.porMes === true }));
  // Um item que não deu para ler deixaria a soma maior que a lista: melhor não oferecer.
  if (falta.length === 0 || falta.length !== o.falta.length) return null;
  return { grau: o.grau, preco: o.preco, soma: o.soma, falta, ultima: o.ultima === true };
}

export function lerEstado(data: unknown): EstadoPacote {
  const d = data as { ligado?: unknown; jaTem?: unknown; oferta?: unknown; motivo?: unknown; card?: { mostrar?: unknown }; assinaturaAtiva?: unknown } | null;
  if (!d || d.ligado !== true) return PACOTE_DESLIGADO;
  const oferta = lerOferta(d.oferta);
  return {
    ligado: true,
    jaTem: d.jaTem === true,
    oferta,
    motivo: typeof d.motivo === 'string' ? (d.motivo as MotivoPacote) : null,
    mostrarCard: !!oferta && d.card?.mostrar === true,
    ...(typeof d.assinaturaAtiva === 'boolean' ? { assinaturaAtiva: d.assinaturaAtiva } : {}),
  };
}

/* ── Erros ── */

export interface ErroPacote {
  /** null = nem chegou resposta (rede, tempo esgotado). */
  status: number | null;
  /** `error` quando é um código (`sem_oferta`). Vazio quando não veio ou é frase. */
  codigo: string;
  motivo: MotivoPacote | null;
  /** `error` quando é uma frase para gente ler. */
  frase: string | null;
  jaTem: boolean;
  pagoAguardando: boolean;
}

/** Código da api (`sem_oferta`, `indisponivel`): minúsculas e sublinhado, sem espaço. Nunca vai para a tela. */
export const ehCodigo = (t: string): boolean => /^[a-z]+(_[a-z]+)*$/.test(t);

export function lerErro(err: unknown): ErroPacote {
  const r = (err as { response?: { status?: number; data?: Record<string, unknown> } } | null)?.response;
  const texto = typeof r?.data?.error === 'string' ? r.data.error.trim() : '';
  return {
    status: r?.status ?? null,
    codigo: ehCodigo(texto) ? texto : '',
    motivo: typeof r?.data?.motivo === 'string' ? (r.data.motivo as MotivoPacote) : null,
    frase: texto && !ehCodigo(texto) ? texto : null,
    jaTem: r?.data?.jaTem === true,
    pagoAguardando: r?.data?.pagoAguardando === true,
  };
}

/** O que o erro ensina sobre a conta. Falha passageira (rede, 5xx) não muda nada. */
export function estadoAposErro(estado: EstadoPacote, e: ErroPacote): EstadoPacote {
  if (e.codigo === 'pacote_desligado') return PACOTE_DESLIGADO;
  if (e.jaTem || e.codigo === 'sem_oferta') {
    const motivo: MotivoPacote | null = e.jaTem ? 'ja_tem_pacote' : e.motivo;
    return { ligado: true, jaTem: motivo === 'ja_tem_pacote', oferta: null, motivo, mostrarCard: false };
  }
  return estado;
}

/** Para onde a tela vai quando gerar o Pix falha. */
export type FalhaDoPix =
  /** Já comprou: mostra o fim. */
  | 'pago'
  /** O dinheiro caiu e a liberação está em andamento. Nunca dizer "nada foi cobrado". */
  | 'aguardando'
  | 'cpf'
  /** Este degrau não gera mais cobrança. */
  | 'valorEncerrado'
  /** A conta deixou de ter oferta, ou a venda foi desligada. */
  | 'semOferta'
  /** Falta algo na conta (400 com frase da api). */
  | 'conta'
  | 'tentarDeNovo';

export function falhaDoPix(e: ErroPacote): FalhaDoPix {
  if (e.jaTem) return 'pago';
  if (e.pagoAguardando) return 'aguardando';
  if (e.codigo === 'degrau_encerrado' || e.codigo === 'degrau_nao_mostrado') return 'valorEncerrado';
  if (e.codigo === 'sem_oferta' || e.codigo === 'pacote_desligado') return 'semOferta';
  if (e.status === 400 && e.frase) return /cpf/i.test(e.frase) ? 'cpf' : 'conta';
  return 'tentarDeNovo';
}

/* ── O card da entrada ── */

/** Telas em que o card nunca abre: parceiro, pagamento, loja (já tem a prateleira) e admin. */
const TELAS_SEM_CARD = ['/parceiro-nexus', '/pix-recorrente', '/produtos', '/admin'];
const dentroDe = (caminho: string, rota: string) => caminho === rota || caminho.startsWith(`${rota}/`);

export interface ContextoDaEntrada {
  caminho: string;
  /** `location.search`. */
  busca: string;
  temEmpresa: boolean;
  upgradeAberto: boolean;
  /** A pessoa já mexeu num campo desta tela. */
  formularioTocado: boolean;
  /** Há outra janela aberta por cima da tela. */
  outraJanela: boolean;
}

/** Bloqueado aqui, tenta de novo na próxima navegação. Quem dá a palavra final é o servidor (`/visto`). */
export function podeAbrirCard(estado: EstadoPacote, c: ContextoDaEntrada): boolean {
  if (!estado.ligado || !estado.oferta || !estado.mostrarCard) return false;
  if (c.upgradeAberto || c.outraJanela) return false;
  if (new URLSearchParams(c.busca).get('welcome') === '1') return false;
  if (TELAS_SEM_CARD.some((r) => dentroDe(c.caminho, r))) return false;
  if (!c.temEmpresa && (c.caminho === '/empresa' || c.caminho === '/inicio')) return false;
  if (dentroDe(c.caminho, '/documentos') && c.formularioTocado) return false;
  return true;
}

/* ── O guia que vem antes do card (empresa e app) ── */

/** O passo do app aparece para quem assina e tem a chave valendo. Fora disso, o quadro é o de sempre. */
export function guiaVale(estado: EstadoPacote): boolean {
  return estado.ligado && estado.motivo !== 'nao_assinante';
}

export type PassoFixo = 'empresa' | 'app';

/** O que continua na tela mesmo com o quadro fechado, até ser feito. */
export function passosFixos(feito: { empresa: boolean; app: boolean }): PassoFixo[] {
  return (['empresa', 'app'] as const).filter((p) => !feito[p]);
}

/* ── Depois de pagar ── */

export type FimDoPagamento =
  /** Tudo aberto. */
  | 'completa'
  /** Pago, mas a assinatura não está em dia: abre quando ela voltar. */
  | 'vencida'
  /** Pago, e o app ainda não viu o acesso abrir. */
  | 'abrindo';

export function fimDoPagamento(a: {
  falta: ItemDoPacote[];
  tem: (id: string) => boolean;
  assinante: boolean;
  /** `/produtos/acessos` respondeu de verdade (falha de rede não vira "assinatura vencida"). */
  respondeu: boolean;
}): FimDoPagamento {
  if (a.falta.every((i) => a.tem(i.id))) return 'completa';
  return a.respondeu && !a.assinante ? 'vencida' : 'abrindo';
}

/** Quem diz se a assinatura está em dia é a api: a conta suspensa ainda tem plano. Sem o campo, vale o que a tela já sabia. */
export function fimComAssinatura(fim: FimDoPagamento, assinaturaAtiva: boolean | undefined): FimDoPagamento {
  if (fim === 'completa' || assinaturaAtiva === undefined) return fim;
  return assinaturaAtiva ? 'abrindo' : 'vencida';
}

/** Com o pacote comprado, "Cancelado, acesso até" do mensal antigo seria mentira. O que ainda renova continua à vista. */
export function adicionalNaTela<T extends { cancelado: boolean }>(ativo: T | null, jaTemPacote: boolean): T | null {
  return ativo && jaTemPacote && ativo.cancelado ? null : ativo;
}

/** Comprou o pacote e está sem a assinatura: convite para reativar, nunca uma compra nova. */
export function pacoteParado(estado: EstadoPacote, temAFerramenta: boolean): boolean {
  return estado.ligado && estado.jaTem && !temAFerramenta;
}
