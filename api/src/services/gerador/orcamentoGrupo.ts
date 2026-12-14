// ─────────────────────────────────────────────────────────────────────────────
// AVISO DE ORÇAMENTO NO GRUPO DE VENDAS (11/12/2026).
//
// Todo orçamento gerado no Gerador (solar, eletroposto, equipamento) vira UMA mensagem no grupo "VENDAS, VENDAS E VENDAS"
// da linha IO. O navegador grava direto em `propostas` (Supabase REST) e o servidor não fica sabendo: por isso a GARANTIA é
// esta varredura, que lê `propostas` e avisa o que ainda não foi avisado. Quem a chama:
//   - POST /gerador/orcamento-aviso/kick (o front dispara depois de gravar; rápido);
//   - GET  /cron/orcamento-aviso (a cada 2 min; rede de segurança, pega o que o kick perdeu).
//
// "Sem furar, sem duplicar":
//  - JANELA: marcador `orcamento_aviso:desde` em system_state. 1ª execução: agora - 60 min. Depois só created_at >= desde,
//    O marcador só anda sobre linhas JÁ resolvidas (enviado/falhou/expirado), com 2 min de folga; se as 30 linhas lidas já são
//    todas resolvidas, vai direto ao created_at da última (a janela nunca trava com os mais novos para trás).
//  - 24 H: orçamento que passou de 24 h sem aviso (linha parada) não some calado: o claim vira `expirado` (não repete) e sai UM
//    e-mail de resumo ao dono (quantidade + códigos), no molde do `expirado` do SolarDoc.
//  - DEDUPE ATÔMICO: claim `orcamento_aviso:<codigo>` em system_state (insert; 23505 = outro já tem). Estados:
//      enviando (em voo) → enviado | pendente (devolvido, com contador de tentativas) | falhou | expirado (24 h).
//    Duas execuções ao mesmo tempo: uma só leva (insert/update condicional).
//  - FALHA QUE PROVA QUE NÃO SAIU (4xx de destino, 429, linha desconectada, "em cooldown": a mesma lista do avisoGrupoSolardoc): libera o
//    claim (pendente), soma a tentativa; na 5ª marca `falhou` e manda UM e-mail ao dono.
//  - FALHA AMBÍGUA (timeout, 5xx, erro de rede: a mensagem PODE ter chegado): marca `falhou`, NUNCA reenvia (reenviar duplica no grupo)
//    e manda UM e-mail ao dono.
//  - UM AVISO POR CLIENTE (14/12/2026): claim `orcamento_aviso_cliente:<hash>` (orcamentoGrupoCliente.ts; chave = nome + cidade normalizados, janela
//    de 30 dias). Outro orçamento do mesmo cliente (qualquer tipo ou consultor) vira `duplicado_cliente`: terminal, sem envio, sem gastar a vez
//    nem o teto, sem e-mail. A reserva só fica quando o aviso SAIU; pendente, falhou, expirado ou cedeu a vez liberam.
//  - Claim em `enviando` há mais de 10 min (a função caiu): se há carimbo do envio, vale enviado (nunca reenvia); senão volta a valer.
//
// ANTI-BAN (a linha IO foi banida em 01/08/2026): sai pela MESMA fila do avisoGrupoSolardoc, sem duplicar a lógica dele:
//  - `sendToGroup(grupo, texto, 'io')` por `enviarAoGrupo` (carimbo `solardoc_aviso_sent:`, erros de linha, trava 4xx de 1 h);
//  - TRAVA PRÓPRIA: o 4xx do grupo de orçamentos grava `orcamento_aviso_trava`, nunca a `quiz_aviso_trava` (o erro daqui não para o
//    aviso de compra do SolarDoc); a pausa da linha 5040 continua de todos;
//  - A COMPRA TEM PRIORIDADE: com aviso de `compra_aviso:` pendente HÁ NO MÁXIMO 30 MIN (ou a vez com ele) e o grupo do SolarDoc
//    ENVIÁVEL agora (id preenchido e sem trava/pausa), o orçamento cede e fica pendente. Grupo do SolarDoc sem id (hoje) ou compra
//    parada há mais de 30 min não seguram o orçamento;
//  - SEM RETRY INTERNO: o envio vai com retries = 0 (o zapiPost retentaria 5xx/rede por dentro, e "5xx e depois 4xx" pareceria "não saiu").
//  - parada do grupo (trava própria/pausa da linha), cooldown da linha, 40 envios/h da linha, ESPAÇAMENTO de 25 s + sorteio e a VEZ de 2 min;
//  - 12 avisos/h do próprio orçamento (a mesma conta do teto avulso do SolarDoc, em balde separado para não mexer no dele);
//  - NUNCA dorme: se qualquer trava não libera, o orçamento fica pendente e o próximo tick envia. No máximo 3 por execução.
//
// Kill-switch: ORCAMENTO_AVISO_OFF=1 vira no-op (só loga). Não mexe em EP_AVISOS_INTERNOS_OFF nem na regra da equipe do eletroposto:
// este é outro canal, pedido pelo dono. Nenhum envio a cliente.
// ─────────────────────────────────────────────────────────────────────────────

import { supabase } from '../../utils/supabase';
import { supabaseGerador } from '../../utils/supabaseGerador';
import { logger } from '../../utils/logger';
import { CHAVE_VEZ_AVULSA, tomarChave, devolverChave, enviarAoGrupo } from '../solardoc/avisoGrupoSolardoc';
import { GRUPO_ORCAMENTOS_ID } from './orcamentoGrupoId';
import { montarTextoOrcamento, tipoDoOrcamento, type PropostaLinha, type TipoOrcamento } from './orcamentoAvisoTexto';
import {
  PREFIXO_CLAIM_ORCAMENTO, CHAVE_JANELA_ORCAMENTO, CHAVE_TRAVA_ORCAMENTO, iso, chaveDe, gravarEstado, tomar, expirar, lerJanela, avancarJanela,
  type EstadoClaim, type LinhaClaim,
} from './orcamentoGrupoClaim';
import { chaveCliente, verReserva, decidirCliente, reservarCliente, liberarCliente } from './orcamentoGrupoCliente';
import { grupoOrcamentos, desligado, emailDono, avisarSemGrupo, porQueNaoAgora, provadoNaoEnviado } from './orcamentoGrupoEnvio';

export { GRUPO_ORCAMENTOS_ID, PREFIXO_CLAIM_ORCAMENTO, CHAVE_JANELA_ORCAMENTO, CHAVE_TRAVA_ORCAMENTO, grupoOrcamentos, provadoNaoEnviado };
export type { EstadoClaim };

const LIMITE_LINHAS = 30;
const MAX_POR_EXECUCAO = 3;
const MAX_TENTATIVAS = 5;
const IDADE_MAXIMA_MS = 24 * 3600_000;
const FOLGA_JANELA_MS = 2 * 60_000;
const LIMITE_MAXIMO_LINHAS = 480;

export interface ItemVarredura { codigo: string; tipo: TipoOrcamento; texto: string }
export interface ResultadoVarredura {
  /** Por que não enviou nada (ou parou no meio): desligado, sem_grupo, trava_4xx, linha_pausada, cooldown, teto, espacando, vez_ocupada, erro_leitura... */
  motivo?: string;
  /** Orçamentos novos ou pendentes encontrados na janela (sem contar os já avisados). */
  candidatos: number;
  enviados: number;
  falhas: number;
  /** Candidatos que ficaram para o próximo tick (trava, teto, limite de 3 ou falha com tentativas restantes). */
  pendentes: number;
  /** Orçamentos que viraram `duplicado_cliente` nesta execução (o cliente já tinha aviso nos últimos 30 dias). */
  duplicados?: number;
  /** Só no dry: o que seria enviado, com o texto. A rota NÃO devolve isto ao navegador. */
  itens?: ItemVarredura[];
}

/** Marca o orçamento como `duplicado_cliente` (terminal) sem enviar nada. true = este processo marcou. */
async function encerrarDuplicado(chave: string, tipo: TipoOrcamento, claim: LinhaClaim | undefined): Promise<boolean> {
  const tomada = await tomar(chave, tipo, claim);
  if (!tomada.ok) return false;
  await gravarEstado(chave, 'duplicado_cliente', tipo, tomada.tentativas);
  return true;
}

// ── a varredura ──────────────────────────────────────────────────────────────

export interface OpcoesVarredura {
  /** Não toma claim, não envia, não grava a janela, não manda e-mail: devolve o que enviaria (com o texto). */
  dry?: boolean;
  /** Relógio da janela (ms, ISO ou Date). Só a janela usa: as travas da linha usam o relógio real. */
  agora?: number | string | Date;
}

const vazio = (motivo?: string): ResultadoVarredura => ({ motivo, candidatos: 0, enviados: 0, falhas: 0, pendentes: 0 });

export async function varrerOrcamentosNovos(opts: OpcoesVarredura = {}): Promise<ResultadoVarredura> {
  const dry = !!opts.dry;
  const agora = opts.agora === undefined ? Date.now() : new Date(opts.agora).getTime();

  if (desligado()) {
    logger.info('orcamento-aviso', 'ORCAMENTO_AVISO_OFF ligado: varredura não envia nada');
    return vazio('desligado');
  }
  const grupo = grupoOrcamentos();
  if (!grupo) {
    if (!dry) await avisarSemGrupo(agora);
    return vazio('sem_grupo');
  }

  // 1) A janela e as linhas.
  const desde = await lerJanela(agora, dry);
  if (desde === null) { logger.warn('orcamento-aviso', 'ler o início da janela falhou: varredura pulada'); return vazio('erro_leitura'); }
  // Sem o corte de 24 h aqui: o que passou de 24 h sem aviso precisa ser LIDO para virar `expirado` (e e-mail), não sumir.
  const inicio = desde;
  // Página de 30. Se vier CHEIA e com o mesmo created_at do começo ao fim (inserção em lote tem o mesmo now()), o marcador não teria como
  // avançar sem pular linha: dobra o limite e lê de novo (até 480) até aparecer um created_at diferente ou a página não encher.
  let limite = LIMITE_LINHAS;
  let bruto: PropostaLinha[] = [];
  for (;;) {
    const { data, error: erroLinhas } = await supabaseGerador.from('propostas')
      .select('codigo, tipo, consultor_nome, cliente_nome, cliente_cidade, kwp, dados, created_at')
      .gte('created_at', iso(inicio)).order('created_at', { ascending: true }).limit(limite);
    if (erroLinhas) { logger.error('orcamento-aviso', 'ler propostas falhou', { erro: erroLinhas.message }); return vazio('erro_leitura'); }
    bruto = (data ?? []) as PropostaLinha[];
    const empatada = bruto.length >= limite && bruto[0]!.created_at === bruto[bruto.length - 1]!.created_at;
    if (!empatada) break;
    if (limite >= LIMITE_MAXIMO_LINHAS) { logger.warn('orcamento-aviso', `mais de ${LIMITE_MAXIMO_LINHAS} orçamentos com o mesmo created_at: o marcador espera`); break; }
    limite *= 2;
  }
  const linhas = bruto.filter(l => String(l.codigo ?? '').trim());
  if (!linhas.length && bruto.length < limite) return vazio();

  // 2) Quais já têm claim (em blocos de 100 chaves: a URL do PostgREST tem limite).
  const claims = new Map<string, LinhaClaim>();
  const chaves = linhas.map(l => chaveDe(String(l.codigo).trim()));
  for (let i = 0; i < chaves.length; i += 100) {
    const { data: dadosClaims, error: erroClaims } = await supabase.from('system_state').select('key, value, updated_at').in('key', chaves.slice(i, i + 100));
    if (erroClaims) { logger.warn('orcamento-aviso', 'ler os claims falhou: varredura pulada', { erro: erroClaims.message }); return vazio('erro_leitura'); }
    for (const c of (dadosClaims ?? []) as LinhaClaim[]) claims.set(c.key, c);
  }

  const resolvido = (l: PropostaLinha): boolean => {
    const e = claims.get(chaveDe(String(l.codigo).trim()))?.value?.estado;
    return e === 'enviado' || e === 'falhou' || e === 'expirado' || e === 'duplicado_cliente';
  };
  const velho = (l: PropostaLinha): boolean => Date.parse(String(l.created_at ?? '')) < agora - IDADE_MAXIMA_MS;

  // 3) Mais de 24 h sem aviso: não some calado. Claim `expirado` (não repete) e UM e-mail de resumo (quantidade + códigos).
  if (!dry) {
    const expirados: string[] = [];
    for (const l of linhas.filter(x => !resolvido(x) && velho(x))) {
      const codigo = String(l.codigo).trim();
      const chave = chaveDe(codigo);
      if (await expirar(chave, tipoDoOrcamento(l), claims.get(chave))) {
        expirados.push(codigo);
        await liberarCliente(chaveCliente(l), codigo);          // expirou sem sair: a reserva do cliente não fica presa
        claims.set(chave, { key: chave, value: { estado: 'expirado' } });
      }
    }
    if (expirados.length) {
      logger.error('orcamento-aviso', `${expirados.length} orçamento(s) passaram de 24 h sem aviso: expirados`, { codigos: expirados });
      await emailDono(
        `Orçamentos sem aviso no grupo por mais de 24 h (${expirados.length})`,
        'Estes orçamentos ficaram mais de 24 horas sem o aviso no grupo de vendas (a linha ou o grupo esteve parado) e não serão mais avisados. Códigos:',
        expirados.join('\n'),
      );
    }
  }
  const abertos = linhas.filter(l => !resolvido(l));
  const candidatos = abertos.filter(l => !velho(l));

  // 4) O marcador só anda sobre o que já está resolvido (o primeiro aberto segura a janela; folga de 2 min). Se as 30 linhas lidas já são
  //    todas resolvidas, vai direto ao created_at da última: senão os mais novos ficariam para trás para sempre.
  if (!dry) {
    // A página CHEIA é medida pelo número BRUTO de linhas lidas (as de código vazio também ocupam a página).
    const ultima = Date.parse(String(bruto[bruto.length - 1]!.created_at ?? ''));
    const cheiaResolvida = !abertos.length && bruto.length >= limite;
    const alvo = abertos.length
      ? Date.parse(String(abertos[0]!.created_at ?? '')) - FOLGA_JANELA_MS
      : cheiaResolvida ? ultima : ultima - FOLGA_JANELA_MS;
    if (Number.isFinite(alvo)) await avancarJanela(desde, alvo);
  }

  if (dry) {
    // O que sairia: o 1º de cada cliente (e só se o cliente não foi avisado nos últimos 30 dias).
    const vistos = new Set<string>();
    const unicos: PropostaLinha[] = [];
    for (const l of candidatos) {
      const cc = chaveCliente(l);
      if (cc) {
        if (vistos.has(cc) || (await verReserva(cc, String(l.codigo).trim())).situacao === 'ocupada') continue;
        vistos.add(cc);
      }
      unicos.push(l);
    }
    const itens = unicos.map(l => ({ codigo: String(l.codigo).trim(), tipo: tipoDoOrcamento(l), texto: montarTextoOrcamento(l) }));
    return { candidatos: unicos.length, enviados: 0, falhas: 0, pendentes: unicos.length, itens };
  }
  if (!candidatos.length) return vazio();

  // 5) Envia, no máximo 3, parando na primeira trava (sem dormir).
  const r: ResultadoVarredura = { candidatos: candidatos.length, enviados: 0, falhas: 0, pendentes: 0, duplicados: 0 };
  let tentados = 0;
  let falhouDeVez = 0;
  for (const l of candidatos) {
    if (tentados >= MAX_POR_EXECUCAO) { r.motivo = r.motivo ?? 'limite_por_execucao'; break; }
    const codigo = String(l.codigo).trim();
    const chave = chaveDe(codigo);
    const tipo = tipoDoOrcamento(l);

    // Um aviso por cliente: se outro orçamento dele já avisou (ou está avisando), este é encerrado ANTES das travas da linha (não gasta vez,
    // teto nem espaçamento). Sem nome de cliente a chave é null e vale o comportamento por código.
    const cliente = chaveCliente(l);
    if (cliente) {
      const dec = await decidirCliente(cliente, codigo);
      if (dec.decisao === 'duplicado') {
        if (await encerrarDuplicado(chave, tipo, claims.get(chave))) r.duplicados!++;
        continue;
      }
      if (dec.decisao !== 'livre') continue;               // o dono da reserva ainda está em voo: espera (não é terminal nem conta como resolvido)
    }
    const trava = await porQueNaoAgora();
    if (trava) { r.motivo = trava; break; }
    const tomada = await tomar(chave, tipo, claims.get(chave));
    if (!tomada.ok) continue;                            // outro já tem (ou já foi): segue para o próximo candidato
    if (cliente) {
      const reserva = await reservarCliente(cliente, codigo, tipo);
      if (!reserva.ok) {
        // Perdeu a corrida (outro orçamento do cliente reservou no mesmo instante, ainda em voo) ou a gravação falhou: devolve o claim sem gastar
        // tentativa; a próxima varredura decide (duplicado se o outro foi enviado, aviso normal se ele foi liberado).
        await gravarEstado(chave, 'pendente', tipo, tomada.tentativas);
        if (reserva.motivo === 'erro') { r.motivo = 'erro_reserva'; break; }
        continue;
      }
    }
    if (!(await tomarChave(CHAVE_VEZ_AVULSA, 2 * 60_000))) {
      // A vez de 2 min é de outro aviso: devolve o claim sem gastar tentativa e deixa para o próximo tick.
      await gravarEstado(chave, 'pendente', tipo, tomada.tentativas);
      await liberarCliente(cliente, codigo);
      r.motivo = 'vez_ocupada';
      break;
    }

    tentados++;
    const texto = montarTextoOrcamento(l);
    const env = await enviarAoGrupo(grupo, texto, [chave], CHAVE_TRAVA_ORCAMENTO, 0);   // retries = 0: 5xx/rede é ambíguo de verdade
    if (env.ok) {
      await gravarEstado(chave, 'enviado', tipo, tomada.tentativas + 1);   // a reserva do cliente fica: o aviso saiu
      r.enviados++;
      continue;
    }
    const tentativas = tomada.tentativas + 1;
    const provado = provadoNaoEnviado(env.erro);
    r.falhas++;
    logger.error('orcamento-aviso', `envio ao grupo falhou (tentativa ${tentativas} de ${MAX_TENTATIVAS}${provado ? '' : ', ambíguo: não reenvia'})`, { codigo, erro: String(env.erro) });
    if (provado) await devolverChave(CHAVE_VEZ_AVULSA);   // provado que não saiu: a vez volta. No ambíguo ela fica (a mensagem pode ter saído).
    if (!provado || tentativas >= MAX_TENTATIVAS) {
      await gravarEstado(chave, 'falhou', tipo, tentativas, { erro: String(env.erro).slice(0, 200), ambiguo: !provado });
      await liberarCliente(cliente, codigo);
      falhouDeVez++;
      await emailDono(
        `Aviso de orçamento não chegou ao grupo (${codigo})`,
        provado
          ? `O WhatsApp falhou ${MAX_TENTATIVAS} vezes ao enviar este aviso ao grupo de orçamentos. Segue o conteúdo:`
          : 'O envio deste aviso ao grupo de orçamentos deu erro que NÃO prova que a mensagem não saiu (timeout, 5xx ou rede). Para não duplicar no grupo, não foi reenviado: confira o grupo. Segue o conteúdo:',
        texto,
      );
    } else {
      await gravarEstado(chave, 'pendente', tipo, tentativas, { erro: String(env.erro).slice(0, 200) });
      await liberarCliente(cliente, codigo);
    }
    // Uma falha encerra a rodada: a linha pode estar em trava/pausa, e o próximo tick reavalia tudo.
    r.motivo = r.motivo ?? 'falha_envio';
    break;
  }
  r.pendentes = Math.max(0, r.candidatos - r.enviados - falhouDeVez - (r.duplicados ?? 0));
  return r;
}
