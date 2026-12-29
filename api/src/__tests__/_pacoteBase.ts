// Base dos testes do pacote de ferramentas: contas, posses e o Asaas de mentira. Não é um arquivo de teste.
import express from 'express';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { vi } from 'vitest';
import { db, limpar, semear } from './helpers/dbFalso';

export const DIA = 86_400_000;
export const CPF = '529.982.247-25';
export const CPF2 = '111.444.777-35';
export const iso = (ms: number): string => new Date(ms).toISOString();
export const CORTE = '2026-11-13T18:30:00-03:00';

export const TABELAS = [
  'users', 'entitlements', 'kit_pedidos', 'kit_progresso', 'limpapro_entitlements', 'limpapro_membros', 'limpapro_aulas', 'system_state',
  'produto_cobrancas', 'sales', 'asaas_pix_assinaturas', 'company', 'feature_events', 'asaas_webhook_events',
];

export function ligar(emails = ''): void {
  process.env.PACOTE_FERRAMENTAS_LIGADO = '1';
  process.env.PACOTE_FERRAMENTAS_SO_EMAILS = emails;
}
export function desligar(): void {
  delete process.env.PACOTE_FERRAMENTAS_LIGADO;
  delete process.env.PACOTE_FERRAMENTAS_SO_EMAILS;
}
/** Adicionais mensais como em produção: ligados e com o corte do Fecha Vendas. */
export function ligarMensais(): void {
  process.env.ADICIONAIS_MENSAIS = '1';
  process.env.ADICIONAIS_CORTE = CORTE;
}

export function zerar(): void {
  limpar(...TABELAS);
  desligar();
  delete process.env.ADICIONAIS_MENSAIS;
  delete process.env.ADICIONAIS_CORTE;
  for (const m of ['warn', 'error', 'info'] as const) vi.spyOn(console, m).mockImplementation(() => {});
}

/** Assinante pago, com 30 dias de conta e sem ferramenta. */
export function assinante(over: Record<string, any> = {}) {
  const id = randomUUID();
  return semear('users', {
    id, email: `${id.slice(0, 8)}@empresa.com.br`, nome: 'Conta Teste', whatsapp: null, plano: 'ilimitado', billing_status: 'active',
    plano_expira_em: null, is_admin: false, curso_vitalicio: false, pack_trial_until: null, app_instalado_em: null,
    created_at: iso(Date.now() - 30 * DIA), offgrid_desde: null, offgrid_credito: 0, ...over,
  });
}

export const posse = (userId: string, produto: string, over: Record<string, any> = {}) =>
  semear('entitlements', { user_id: userId, produto, origem: 'compra', expira_em: null, obs: null, order_id: null, ...over });

export const mensal = (userId: string, produto: string, over: Record<string, any> = {}) =>
  posse(userId, produto, { expira_em: iso(Date.now() + 20 * DIA), obs: `adicional:cartao:${produto}`, order_id: 'sub_1', ...over });

export const pacotePago = (userId: string, over: Record<string, any> = {}) => {
  const id = randomUUID();
  return semear('produto_cobrancas', {
    id, user_id: userId, produto: 'pacote-ferramentas', valor: 97, cpf: '52998224725', asaas_payment_id: `pay_${id.slice(0, 8)}`,
    status: 'pago', pago_em: iso(Date.now() - DIA), liberado_em: iso(Date.now() - DIA), criado_em: iso(Date.now() - 2 * DIA), ...over,
  });
};

export const estadoGravado = (chave: string): any => (db.system_state ?? []).find((l) => l.key === chave)?.value;
export const eventos = (tipo: string) => (db.feature_events ?? []).filter((e) => e.feature === 'pacote' && e.event_type === tipo);

export async function app() {
  const { default: rotas } = await import('../routes/produtos');
  const a = express();
  a.use(express.json());
  a.use('/produtos', rotas);
  return a;
}

/** Cliente HTTP das rotas reais, como o usuário dado. Precisa do mock de `../middleware/auth`. */
export function cliente(a: express.Express, userId: string) {
  return {
    get: (rota: string) => request(a).get(`/produtos${rota}`).set('x-user', userId),
    post: (rota: string, corpo: Record<string, unknown> = {}) => request(a).post(`/produtos${rota}`).set('x-user', userId).send(corpo),
  };
}

export interface Asaas { criados: Array<{ id: string; valor: number; descricao: string }>; apagados: string[]; pagos: Set<string>; deleteFalha: boolean;
  /** Segura a criação da cobrança até este tanto de pedidos chegar: força a corrida de verdade. */
  juntar?: { quantos: number; soltar: () => void; todos: Promise<void> } | null;
}

/** Asaas em memória: cria, apaga e responde o status do pagamento. */
export function asaasFalso(estado: Asaas) {
  return async (path: string, init?: { method?: string; body?: any }): Promise<any> => {
    const metodo = init?.method ?? 'GET';
    if (path === '/payments' && metodo === 'POST') {
      const id = `pay_${estado.criados.length + 1}`;
      estado.criados.push({ id, valor: init!.body.value, descricao: init!.body.description });
      if (estado.juntar) {
        if (estado.criados.length >= estado.juntar.quantos) estado.juntar.soltar();
        await estado.juntar.todos;
      }
      return { id };
    }
    if (/\/pixQrCode$/.test(path)) {
      return { encodedImage: 'QR', payload: `COPIA_${path.split('/')[2]}`, expirationDate: `${iso(Date.now() + 2 * DIA - 3 * 3600_000).slice(0, 10)} 23:59:59` };
    }
    const id = path.split('/').pop() as string;
    if (metodo === 'DELETE') { if (estado.deleteFalha) throw new Error('nao apagou'); estado.apagados.push(id); return {}; }
    const linha = (db.produto_cobrancas ?? []).find((c) => c.asaas_payment_id === id);
    return { status: estado.pagos.has(id) ? 'RECEIVED' : 'PENDING', value: Number(linha?.valor) };
  };
}
