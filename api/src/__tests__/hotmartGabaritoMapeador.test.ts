import { describe, it, expect } from 'vitest';
import {
  mapearHotmartGabarito, semDadosPessoais, regraDeUpdate, utmDoSck, ehProdutoDeFora,
  PRODUTO_GABARITO, PRODUTO_BUMP,
} from '../controllers/hotmartGabaritoController';

const SCK = 'FB|Gabarito - Historinha - ABO|120210000000001|Conjunto 1|120210000000002|AD8|120210000000003|Instagram_Reels';

function payload(over: { event?: string; produto?: string; bump?: boolean; sck?: string | null; price?: unknown; full?: unknown; tx?: string | null } = {}) {
  const compra: Record<string, unknown> = {
    transaction: over.tx === null ? undefined : over.tx ?? 'HP1111111111',
    price: { value: over.price ?? 37.0, currency_value: 'BRL' },
    full_price: { value: over.full ?? 37.0, currency_value: 'BRL' },
    order_bump: over.bump ? { is_order_bump: true, parent_purchase_transaction: 'HP0000000001' } : { is_order_bump: false },
    origin: over.sck === null ? {} : { sck: over.sck ?? SCK },
    status: 'APPROVED',
  };
  return {
    id: 'evt-1',
    event: over.event ?? 'PURCHASE_APPROVED',
    hottok: 'SEGREDO-HOTTOK',
    data: {
      product: { id: Number(over.produto ?? PRODUTO_GABARITO), name: 'x' },
      buyer: { email: 'comprador@exemplo.com', name: 'Fulano de Tal', document: '12345678900', checkout_phone: '34999990000', address: { zip_code: '38400000' } },
      purchase: compra,
    },
  };
}

describe('mapearHotmartGabarito', () => {
  it('compra aprovada do principal com sck vira a linha completa, sem comprador', () => {
    const l = mapearHotmartGabarito(payload())!;
    expect(l).toMatchObject({
      event_type: 'purchase', order_id: 'HP1111111111', buyer_email: null, buyer_name: null,
      product_name: 'Gabarito Solar (Hotmart)', status: 'paid', amount_cents: 3700,
      utm_source: 'FB', utm_campaign: 'Gabarito - Historinha - ABO|120210000000001',
      utm_medium: 'Conjunto 1|120210000000002', utm_content: 'AD8|120210000000003', utm_term: 'Instagram_Reels',
    });
    // o gestor tira o id do anúncio com utm_content.split('|')[1]
    expect(l.utm_content!.split('|')[1]).toBe('120210000000003');
    const texto = JSON.stringify(l);
    expect(texto).not.toContain('comprador@exemplo.com');
    expect(texto).not.toContain('Fulano');
    expect(texto).not.toContain('SEGREDO-HOTTOK');
    expect(texto).not.toContain('12345678900');
  });

  it('bump vira purchase_bump, por flag ou por produto, e guarda o pedido pai no raw', () => {
    const porFlag = mapearHotmartGabarito(payload({ bump: true }))!;
    expect(porFlag.event_type).toBe('purchase_bump');
    expect(porFlag.raw.parent_purchase_transaction).toBe('HP0000000001');
    const porProduto = mapearHotmartGabarito(payload({ produto: PRODUTO_BUMP, price: 9.9 }))!;
    expect(porProduto.event_type).toBe('purchase_bump');
    expect(porProduto.product_name).toBe('Copia e Cola (Hotmart)');
    expect(porProduto.amount_cents).toBe(990);
  });

  it.each([
    ['9203725', 'Simulador do Tá Caro (Hotmart)'],
    ['9203605', 'Planilha do Preço Mínimo (Hotmart)'],
    ['9203632', '30 dias de Status (Hotmart)'],
  ])('bump novo %s vira purchase_bump com o product_name certo', (id, nome) => {
    const p = payload({ produto: id, price: 19.9 });
    const l = mapearHotmartGabarito(p)!;
    expect(l.event_type).toBe('purchase_bump');
    expect(l.product_name).toBe(nome);
    expect(l.status).toBe('paid');
    expect(l.amount_cents).toBe(1990);
    expect(l.utm_content).toBe('AD8|120210000000003');
    expect(ehProdutoDeFora(p)).toBe(false);
    expect(JSON.stringify(l)).not.toContain('comprador@exemplo.com');
  });

  it('produto do Fichas na Mão é ignorado', () => {
    const p = payload({ produto: '1234567' });
    expect(mapearHotmartGabarito(p)).toBeNull();
    expect(ehProdutoDeFora(p)).toBe(true);
  });

  it('mapeia cada evento para o status certo', () => {
    const casos: Array<[string, string | null]> = [
      ['PURCHASE_APPROVED', 'paid'], ['PURCHASE_COMPLETE', 'paid'], ['PURCHASE_REFUNDED', 'refunded'],
      ['PURCHASE_CHARGEBACK', 'chargeback'], ['PURCHASE_PROTEST', 'chargeback'],
      ['PURCHASE_BILLET_PRINTED', 'waiting_payment'], ['PURCHASE_DELAYED', 'waiting_payment'],
      ['PURCHASE_CANCELED', 'canceled'], ['PURCHASE_EXPIRED', 'canceled'],
      ['PURCHASE_OUT_OF_SHOPPING_CART', null], ['SUBSCRIPTION_CANCELLATION', null], ['CLUB_FIRST_ACCESS', null], ['SWITCH_PLAN', null],
    ];
    for (const [evento, esperado] of casos) {
      expect(mapearHotmartGabarito(payload({ event: evento }))?.status ?? null, evento).toBe(esperado);
    }
  });

  it('sem nome de evento usa data.purchase.status', () => {
    const p: any = payload();
    delete p.event;
    p.data.purchase.status = 'WAITING_PAYMENT';
    expect(mapearHotmartGabarito(p)!.status).toBe('waiting_payment');
  });

  it('sem idAd numérico depois de um nome AD<n> não grava nenhum utm', () => {
    for (const sck of ['', 'FB|so|tres', 'qualquer coisa', 'FB|c|1|a|2|criativo|3|p', 'FB|c|1|a|2|AD8|abc|p', null]) {
      const l = mapearHotmartGabarito(payload({ sck: sck as string | null }))!;
      expect(l).not.toBeNull();
      expect(Object.keys(l).filter((k) => k.startsWith('utm_')), String(sck)).toEqual([]);
    }
    expect(utmDoSck(undefined)).toBeNull();
  });

  it('sck codificado: %7C, + no lugar de espaço e % solto que não decodifica', () => {
    const cod = utmDoSck('FB%7CCamp%7C111%7CConj%7C222%7CAD8%7C333%7CFeed');
    expect(cod).toMatchObject({ utm_source: 'FB', utm_campaign: 'Camp|111', utm_medium: 'Conj|222', utm_content: 'AD8|333', utm_term: 'Feed' });
    const mais = utmDoSck('FB|Gabarito+Historinha|111|Conjunto+1|222|AD8|333|Instagram+Reels');
    expect(mais).toMatchObject({ utm_campaign: 'Gabarito Historinha|111', utm_medium: 'Conjunto 1|222', utm_term: 'Instagram Reels' });
    const quebrado = utmDoSck('FB|Camp 100%|111|Conj|222|AD8|333|Feed');   // decodeURIComponent lança: segue sem decodificar
    expect(quebrado).toMatchObject({ utm_campaign: 'Camp 100%|111', utm_content: 'AD8|333' });
  });

  it('nome do anúncio com sufixo vira o utm_content inteiro', () => {
    expect(utmDoSck('FB|Camp|111|Conj|222|AD11 - historinha esposa|333|Feed')).toMatchObject({
      utm_content: 'AD11 - historinha esposa|333', utm_campaign: 'Camp|111',
    });
  });

  it('posicionamento vazio é aceito e o utm_term fica de fora', () => {
    const u = utmDoSck('FB|Camp|111|Conj|222|AD8|333|')!;
    expect(u.utm_content).toBe('AD8|333');
    expect(u.utm_campaign).toBe('Camp|111');
    expect('utm_term' in u).toBe(false);
  });

  it('| no nome da campanha: só utm_content e utm_source (FB), o resto fica de fora', () => {
    const u = utmDoSck('FB|Gabarito | Historinha|111|Conj|222|AD8|333|Feed')!;
    expect(u).toEqual({ utm_content: 'AD8|333', utm_source: 'FB' });
    expect(utmDoSck('XX|Camp|a|b|c|d|AD8|333|Feed')).toEqual({ utm_content: 'AD8|333' });
  });

  it('valor: price.value em reais decimais, full_price de reserva, e sem transação não grava', () => {
    expect(mapearHotmartGabarito(payload({ price: 36.9 }))!.amount_cents).toBe(3690);
    expect(mapearHotmartGabarito(payload({ price: 19.99 }))!.amount_cents).toBe(1999);
    const p: any = payload({ full: 47 });
    delete p.data.purchase.price;
    expect(mapearHotmartGabarito(p)!.amount_cents).toBe(4700);
    expect(mapearHotmartGabarito(payload({ tx: null }))).toBeNull();
  });
});

describe('semDadosPessoais', () => {
  it('remove e-mail, nome e o resto do comprador, e o hottok, sem alterar o original', () => {
    const original = payload();
    const limpo = semDadosPessoais(original) as any;
    expect(limpo.data.buyer).toBeUndefined();
    expect(limpo.hottok).toBeUndefined();
    expect(limpo.data.purchase.transaction).toBe('HP1111111111');
    const t = JSON.stringify(limpo);
    expect(t).not.toContain('comprador@exemplo.com');
    expect(t).not.toContain('Fulano');
    expect(original.data.buyer.email).toBe('comprador@exemplo.com');
  });

  it('tira ip, buyer_ip, data.user e data.producer, e mantém product.name', () => {
    const p: any = payload();
    p.data.purchase.buyer_ip = '200.1.2.3';
    p.data.purchase.checkout_phone = '34999990000';
    p.data.purchase.payment = { ip_address: '1.1.1.1', type: 'PIX', cellphone: '3499' };
    p.data.user = { name: 'Dona do Produto', ucode: 'abc' };
    p.data.producer = { name: 'Produtor', legal_nature: 'Pessoa Física' };
    p.data.product.name = 'Gabarito Solar';
    const limpo = semDadosPessoais(p) as any;
    expect(limpo.data.user).toBeUndefined();
    expect(limpo.data.producer).toBeUndefined();
    expect(limpo.data.purchase.buyer_ip).toBeUndefined();
    expect(limpo.data.purchase.checkout_phone).toBeUndefined();
    expect(limpo.data.purchase.payment).toEqual({ type: 'PIX' });
    expect(limpo.data.product.name).toBe('Gabarito Solar');
    const t = JSON.stringify(limpo);
    for (const x of ['Dona do Produto', 'Produtor', '200.1.2.3']) expect(t).not.toContain(x);
    // e o mapeador herda isso no raw
    expect(JSON.stringify(mapearHotmartGabarito(p)!.raw)).not.toContain('200.1.2.3');
  });

  it('tira hottok aninhado e e-mail solto em texto', () => {
    const limpo = semDadosPessoais({ a: { HOTTOK: 'x', nota: 'fale com a@b.com' }, ok: 1 }) as any;
    expect(limpo.a.HOTTOK).toBeUndefined();
    expect(limpo.a.nota).toBe('[removido]');
    expect(limpo.ok).toBe(1);
  });
});

describe('regraDeUpdate (precedência de status)', () => {
  it('paid só atualiza de nulo, waiting_payment, canceled ou paid: nunca de refunded/chargeback', () => {
    expect(regraDeUpdate('paid')).toEqual({ qualquer: false, de: ['waiting_payment', 'canceled', 'paid'], aceitaNulo: true });
  });
  it('refunded e chargeback atualizam de qualquer status', () => {
    expect(regraDeUpdate('refunded')?.qualquer).toBe(true);
    expect(regraDeUpdate('chargeback')?.qualquer).toBe(true);
  });
  it('waiting_payment não atualiza; canceled só de waiting_payment', () => {
    expect(regraDeUpdate('waiting_payment')).toBeNull();
    expect(regraDeUpdate('canceled')).toEqual({ qualquer: false, de: ['waiting_payment'], aceitaNulo: false });
  });
});
