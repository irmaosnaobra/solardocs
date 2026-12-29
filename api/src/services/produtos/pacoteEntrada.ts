/**
 * PACOTE DE FERRAMENTAS: o comprovante no WhatsApp. O valor do pacote (97, 77, 57 ou o da escada própria) não pode seguir para
 * o trilho da mensalidade, que o somaria como 1 mês ou como pagamento parcial. A imagem nunca libera: quem confirma é o Asaas.
 *
 * Só responde pela conta que tem cobrança do pacote com exatamente este valor. Sem ela devolve null, e tudo segue como sempre.
 * Se o valor for também o da mensalidade, só com o código do Pix igual ao do pacote: na dúvida, é a mensalidade.
 */

import { createHash } from 'crypto';
import { supabase } from '../../utils/supabase';
import { logger } from '../../utils/logger';
import { sendOpsAlert } from '../../utils/mailer';
import { sendHuman, type ZapiInstance } from '../agents/zapiClient';
import { asaasFetch } from '../asaas/asaasClient';
import { cobrancaDoCodigo, mesmoPix, reservarCodigo } from './pacoteCodigo';
import { inserir, lerChaves } from './pacoteEscada';
import { PACOTE_ID } from './pacoteRegras';
import { COLUNAS, STATUS_ASAAS_PAGO, refDaCobranca, tratarWebhookProduto, type CobrancaProduto } from './produtoPix';

const DIA_MS = 86_400_000;
const JANELA_MS = 40 * DIA_MS;
/** O robô só aceita comprovante de até 6 dias: depois de 7 liberada, um Pix do mesmo valor já não é o do pacote. */
const LIBERADA_MS = 7 * DIA_MS;

// Textos travados: não mudar palavra.
const TEXTO_CONFIRMADO = 'Recebi seu comprovante do pacote de ferramentas. O banco já confirmou o pagamento e as ferramentas estão liberadas no app.';
const TEXTO_CONFERINDO = 'Recebi seu comprovante do pacote de ferramentas, mas ainda não tenho a confirmação do banco sobre esse pagamento. Já avisei a equipe para conferir.';

const centavos = (v: unknown): number => Math.round(Number(v) * 100);
const esc = (t: unknown): string => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const agora = (): { em: string } => ({ em: new Date().toISOString() });

/** As cobranças do pacote que um comprovante de hoje pode pagar: aberta (ou paga sem liberar), ou liberada há pouco. Erro de banco LANÇA. */
async function cobrancasRecentes(userId: string): Promise<CobrancaProduto[]> {
  const { data, error } = await supabase.from('produto_cobrancas').select(COLUNAS).eq('user_id', userId).eq('produto', PACOTE_ID)
    .gte('criado_em', new Date(Date.now() - JANELA_MS).toISOString()).limit(50);
  if (error) throw new Error(`produto_cobrancas: ${error.message ?? 'erro'}`);
  return ((data ?? []) as unknown as CobrancaProduto[]).filter((c) => (c.liberado_em
    ? Date.now() - Date.parse(c.liberado_em) < LIBERADA_MS
    : c.status === 'pendente' || c.status === 'pago'));
}

/** Vale a pena ler a imagem de quem paga a assinatura no cartão? Sem cobrança do pacote (ou sem conseguir ler), não. */
export async function temCobrancaRecenteDoPacote(userId: string): Promise<boolean> {
  try { return (await cobrancasRecentes(userId)).length > 0; } catch (err) {
    logger.error('pacote', 'comprovante: ler as cobrancas da conta', err);
    return false;
  }
}

/** As cobranças que este comprovante pode ser. No preço da mensalidade, só a que foi paga por este mesmo Pix. */
async function asDesteComprovante(cobrancas: CobrancaProduto[], valor: number, e2eKey: string | null): Promise<CobrancaProduto[]> {
  const casam = cobrancas.filter((c) => centavos(c.valor) === centavos(valor));
  if (!casam.length) return [];
  const { VALOR_RENOVACAO_PIX } = await import('../agents/whatsapp/pixComprovanteService');
  if (centavos(valor) !== centavos(VALOR_RENOVACAO_PIX)) return casam;
  if (!e2eKey) return [];
  const iguais = await Promise.all(casam.map((c) => mesmoPix(c, e2eKey)));
  return casam.filter((_, i) => iguais[i]);
}

/** Pergunta ao Asaas e, se pagou, libera pelo mesmo caminho do webhook (que confere o valor e é idempotente). */
async function liberarSePaga(c: CobrancaProduto): Promise<boolean> {
  try {
    const p = await asaasFetch<{ status?: string; value?: number }>(`/payments/${c.asaas_payment_id}`);
    if (!STATUS_ASAAS_PAGO.has(String(p?.status ?? '').toUpperCase())) return false;
    const pagamento = { id: c.asaas_payment_id, value: p?.value, externalReference: refDaCobranca(c.produto, c.id, String(c.user_id)) };
    return (await tratarWebhookProduto('PAYMENT_RECEIVED', pagamento)).tratado;
  } catch (err) {
    logger.error('pacote', `comprovante: conferir a cobranca ${c.id}`, err);
    return false;
  }
}

/** Roda uma vez por chave. Sem conseguir gravar a marca ainda roda (repetido é melhor que perdido); se falhar, a marca sai. */
async function umaVez(chave: string, fazer: () => Promise<unknown>): Promise<void> {
  try {
    if (!(await inserir(chave, agora()))) return;
  } catch (err) {
    logger.error('pacote', 'comprovante: gravar a marca', err);
  }
  try {
    await fazer();
  } catch (err) {
    logger.error('pacote', 'comprovante: envio falhou', err);
    await supabase.from('system_state').delete().eq('key', chave);
  }
}

async function avisarOperacao(c: CobrancaProduto, id: string, outroPix: boolean): Promise<void> {
  const cobranca = `cobrança <strong>${esc(c.id)}</strong> (R$ ${Number(c.valor).toFixed(2)}, pagamento ${esc(c.asaas_payment_id)}), conta ${esc(c.user_id)}`;
  if (outroPix) {
    await umaVez(`pacote_comprovante_outro:${c.id}:${id}`, () => sendOpsAlert(
      'Pacote de ferramentas: possível segundo Pix',
      `<p>Chegou no WhatsApp um comprovante com código diferente do Pix que pagou a ${cobranca}. O pacote já estava liberado e nada foi somado.</p>
       <p>Confira no extrato se entraram dois e, se for o caso, devolva um.</p>`,
    ));
    return;
  }
  await umaVez(`pacote_comprovante:${c.id}`, () => sendOpsAlert(
    'Pacote de ferramentas: comprovante sem pagamento confirmado',
    `<p>Chegou no WhatsApp um comprovante com o valor da ${cobranca}, mas o Asaas não confirma este pagamento (ou não respondeu). Nada foi liberado nem creditado.</p>
     <p>Confira no extrato. Se o dinheiro entrou por fora, libere na mão; se era a mensalidade, credite no /admin.</p>`,
  ));
}

/**
 * null = não é do pacote, segue o trilho de hoje. `tratado` = o cliente já teve a resposta e nada foi creditado. Nunca lança.
 */
export async function interceptarComprovantePacote(a: {
  user: { id: string }; valor: number; e2eKey: string | null; dedupKey: string; cleanPhone: string; originInstance: ZapiInstance;
}): Promise<{ tratado: true } | null> {
  let casam: CobrancaProduto[];
  try {
    casam = await asDesteComprovante(await cobrancasRecentes(a.user.id), a.valor, a.e2eKey);
  } catch (err) {
    logger.error('pacote', 'comprovante: ler as cobrancas da conta', err);
    return null;
  }
  if (!casam.length) return null;

  let pago = false;
  let outroPix: CobrancaProduto | null = null;
  for (const c of casam) {
    if (c.status === 'reembolsado') continue;
    if (!c.liberado_em && !(await liberarSePaga(c))) continue;
    const mesmo = await mesmoPix(c, a.e2eKey);
    if (c.liberado_em && mesmo === false) { outroPix = c; continue; }
    pago = true;
    // Sem o código do pagamento não dá para dizer que é outro Pix: vale como o que liberou. O código de outro Pix, ou de cobrança
    // sem pagamento confirmado, fica livre: pode ser o débito automático do plano, que credita o mês pelo webhook.
    if (mesmo !== false) await reservarCodigo(c, a.e2eKey);
  }

  // Em resumo, porque a chave do comprovante leva o telefone.
  const id = createHash('sha256').update(a.e2eKey ?? a.dedupKey).digest('hex').slice(0, 24);
  const chave = (estado: string): string => `pacote_resposta:${a.user.id}:${estado}:${id}`;
  if (!pago) {
    await avisarOperacao(outroPix ?? casam[0], id, !!outroPix);
    // Este comprovante já ouviu "confirmado": uma falha de agora não desdiz isso.
    try { if ((await lerChaves([chave('confirmado')])).size) return { tratado: true }; } catch (err) {
      logger.error('pacote', 'comprovante: ler a resposta anterior', err);
    }
  }
  await umaVez(chave(pago ? 'confirmado' : 'conferindo'), () =>
    sendHuman(a.cleanPhone, [pago ? TEXTO_CONFIRMADO : TEXTO_CONFERINDO], a.originInstance, { maxBolhas: 1 }));
  return { tratado: true };
}

/**
 * Número que não é o da conta: lá o código já guardado reprova o comprovante antes de chegar aqui. Se quem guardou foi o pacote
 * DESTA conta (na liberação ou num comprovante anterior), vale a resposta de sempre. null = o código é de outra conta ou compra.
 */
export async function reenvioDoPacote(a: Parameters<typeof interceptarComprovantePacote>[0]): Promise<{ tratado: true } | null> {
  return await cobrancaDoCodigo(a.e2eKey, a.user.id) ? interceptarComprovantePacote(a) : null;
}
