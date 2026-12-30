// ─────────────────────────────────────────────────────────────────────────────
// DOCUMENTOS e RELATÓRIO DE ENGENHARIA da ficha de clientes do /gerador (14/10/2026).
//
// Módulo PURO (sem rede, sem banco): catálogo de itens por linha, chave e caminho,
// normalização dos metadados e montagem do relatório.
//
// O que mora onde:
//   - arquivos ........ bucket PRIVADO `fichas-docs` do banco principal; caminho
//                       `<linha>/<codigo>/<uuid>.<ext>`, sempre escolhido pelo servidor
//   - metadados ....... `system_state`, chave `docs_cliente:<linha>:<codigo>`
//
// O `system_state` é legível com a chave publishable do banco principal (achado de
// 14/10). Por isso o metadado guarda SÓ: slot, caminho, mime, bytes, em e por. NUNCA
// o nome original do arquivo, que costuma trazer nome de cliente. A trilha também não
// guarda nome nem caminho.
//
// O relatório (pacote de homologação da engenharia parceira) NUNCA leva dinheiro, nem para sócio: cada seção sai de uma
// lista escrita de campos, sem herdar grupo de coluna.
// ─────────────────────────────────────────────────────────────────────────────
import crypto from 'crypto';
import { codigoCanonico } from './solarObras';
import {
  celulaDe, isoParaBR,
  type Coluna, type ColunaInterna, type Valor, type RegistroGestao,
} from './gestaoClientes';
import { colunasFichaPara, celulaFicha, type CardVendido } from './fichaEletroposto';
import { lerCoordenadas } from './coordenadas';
import { semDinheiro, semDinheiroEstreito } from './semDinheiro';
import { nomeComparavel } from './nomesComparaveis';

// `vendasolar` (20/10/2026): a venda SOLAR tendo o CARD VENDIDO como centro (código = id do card, como no eletroposto).
// `solar` segue sendo a venda da planilha mãe (`#NNNN`). As duas convivem: o card e a venda ficam ligados pelo hub
// (`venda_solar:<card>` no `system_state`, veja `vendaSolarHub.ts`).
// Documentos de EMPRESA (não de venda), só para a equipe NEXUS (docsParceiro.ts): `parceiro` = quem está no portal (código = UUID de
// `nexus_parceiros`); `integrador` = quem só respondeu o quiz (código = id de `eletroposto_parceria`, lado integrador, banco do Gerador).
export type Linha = 'solar' | 'eletroposto' | 'vendasolar' | 'parceiro' | 'integrador';
export const LINHAS: readonly Linha[] = ['solar', 'eletroposto', 'vendasolar', 'parceiro', 'integrador'];
export const ehLinha = (x: unknown): x is Linha => (LINHAS as readonly unknown[]).includes(x);
export const ehLinhaDeEmpresa = (x: unknown): boolean => x === 'parceiro' || x === 'integrador';

export const LIMITE_BYTES = 50 * 1024 * 1024;
/** O teto em texto ("50 MB"), derivado de LIMITE_BYTES, para as mensagens não repetirem o número à mão. */
export const LIMITE_TEXTO = `${LIMITE_BYTES / (1024 * 1024)} MB`;
export const BUCKET_DOCS = 'fichas-docs';
export const MIMES_ACEITOS: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/**
 * KMZ e KML do Google Earth (18/11/2026): SÓ o item `kmz` aceita estes tipos (`mimeServeAoItem`). Ficam fora de `MIMES_ACEITOS`, que
 * continua sendo a lista dos outros itens; o bucket aceita as duas listas (`MIMES_DO_BUCKET`).
 */
export const MIMES_KMZ: readonly string[] = ['application/vnd.google-earth.kmz', 'application/vnd.google-earth.kml+xml'];
/**
 * XML de nota fiscal (05/12/2026): SÓ o lugar de espera `a_conferir` aceita (`mimeServeAoItem`), e dali o XML só segue para a Compra (`anexar-compra`). `text/xml`
 * chega do navegador mas nunca é guardado: vira `application/xml` (`mimeDoXml`), o único tipo de XML que o bucket aceita e que a extensão `.xml` devolve.
 */
export const MIME_XML = 'application/xml';
export const LIMITE_XML_BYTES = 1_000_000;   // o mesmo teto do XML da Compra (`MAX_BYTES_XML` do financeiro)
export const mimeDoXml = (mime: string): string => (mime === 'text/xml' || mime === MIME_XML ? MIME_XML : mime);
/** O bucket aceita o XML sem passo manual: `garantirBucketDocs` confere se a lista do bucket CONTÉM `MIMES_DO_BUCKET` e, se faltar tipo, chama `updateBucket` sozinho. */
export const MIMES_DO_BUCKET: readonly string[] = [...MIMES_ACEITOS, ...MIMES_KMZ, MIME_XML];
export const EXT_POR_MIME: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
  'application/vnd.google-earth.kmz': 'kmz', 'application/vnd.google-earth.kml+xml': 'kml', [MIME_XML]: 'xml',
};

/** A extensão (sem ponto, minúscula) de um nome de arquivo ou da própria extensão. O nome NUNCA é guardado: só serve para decidir o tipo. */
export function extDoArquivo(x: unknown): string {
  const m = /\.?([a-z0-9]{2,5})$/.exec(String(x ?? '').trim().toLowerCase());
  return m ? m[1] : '';
}

/**
 * O tipo certo de um envio para o item `kmz`, ou null quando não é KMZ nem KML. O navegador costuma mandar `application/zip` ou
 * `application/octet-stream` (ou nada) para .kmz: esses só valem com a extensão .kmz (octet-stream também com .kml) e viram o tipo do Google Earth.
 */
export function mimeDoKmz(mime: string, ext: string): string | null {
  if (MIMES_KMZ.includes(mime)) return mime;
  if (mime === 'application/zip' || mime === 'application/x-zip-compressed') return ext === 'kmz' ? 'application/vnd.google-earth.kmz' : null;
  if (mime === 'application/octet-stream') return ext === 'kmz' ? 'application/vnd.google-earth.kmz' : ext === 'kml' ? 'application/vnd.google-earth.kml+xml' : null;
  return null;
}
const MAX_ARQUIVOS = 100;         // por venda
const MAX_POR_ITEM_VARIOS = 40;   // fotos de um item que aceita vários (o `outros` vai até o teto da venda)
const MAX_TRILHA = 50;
export const LIMITES = { total: MAX_ARQUIVOS, porItem: MAX_POR_ITEM_VARIOS, outros: MAX_ARQUIVOS, trilha: MAX_TRILHA } as const;
/** Jornada, fase 2: o álbum da obra (400 fotos) e o teto da venda solar (600 arquivos). Os outros catálogos seguem em 100. */
export const LIMITE_ALBUM = 400;
/** O álbum opcional "Outras fotos da conclusão" (`ent_extra`, etapa 7). */
export const LIMITE_ALBUM_CONCLUSAO = 100;
export const TETO_VENDA_SOLAR = 600;
/**
 * Anexador (05/12/2026): o lugar de ESPERA da venda solar. A pessoa sobe vários arquivos de uma vez, a IA SUGERE o tipo de cada um, a pessoa
 * confirma na tela e só então eles vão para o item certo, em lote. Nada o lê (nem a leitura por IA, nem o Trello, nem o relatório): é fila de
 * espera, não documento entregue. Aceita vários, no máximo `MAX_A_CONFERIR` ao mesmo tempo, e conta no teto da venda.
 */
export const SLOT_A_CONFERIR = 'a_conferir';
export const MAX_A_CONFERIR = 60;
export const tetoDaVenda = (linha?: string): number => (linha === 'vendasolar' ? TETO_VENDA_SOLAR : MAX_ARQUIVOS);

// ── Catálogo ─────────────────────────────────────────────────────────────────

export type Aceita = 'imagem' | 'pdf' | 'ambos' | 'kmz';
export interface ItemDoc {
  chave: string; rotulo: string; aceita: Aceita; obrigatorio: boolean; varios: boolean;
  /** Jornada, fase 2: a etapa (4 a 8) a que o item pertence; a tela do quadro `vdc` só mostra os de etapa menor que 4. */ etapa?: number;
  /** O item aceita, no lugar do arquivo, um LINK do endereço (Google Maps ou coordenadas; 01/12/2026). Só o `kmz`. O link conta como item feito. */
  link?: true;
}

const it = (chave: string, rotulo: string, aceita: Aceita, obrigatorio: boolean, varios = false, etapa?: number): ItemDoc =>
  (etapa === undefined ? { chave, rotulo, aceita, obrigatorio, varios } : { chave, rotulo, aceita, obrigatorio, varios, etapa });

// Os documentos de uma empresa (linhas `parceiro` e `integrador`, o mesmo catálogo). Nenhum é obrigatório: não há portão nem relatório.
const CATALOGO_EMPRESA: readonly ItemDoc[] = [
  it('contrato_social', 'Contrato social', 'ambos', false),
  it('cartao_cnpj', 'Cartão CNPJ', 'ambos', false),
  it('doc_responsavel', 'Documento do responsável', 'ambos', false),
  it('comprovante_endereco', 'Comprovante de endereço da empresa', 'ambos', false),
  it('contrato_nexus', 'Contrato com a NEXUS', 'ambos', false),
  it('certificados', 'Certificados e registros', 'ambos', false, true),
  it('fotos_obras', 'Fotos de obras', 'imagem', false, true),
  it('outros', 'Outros', 'ambos', false, true),
];

// Os 4 itens de foto que já existem no dossiê (fachada, padrão, disjuntor, medidor) seguem só imagem, como lá.
// Obrigatório = os documentos e as fotos principais; "outros" nunca é. No eletroposto, procuração e anuência só
// valem quando o caso pede (cedente que não é dono sozinho, inquilino), então não travam o relatório.
export const CATALOGO: Record<Linha, readonly ItemDoc[]> = {
  solar: [
    it('documento', 'CNH ou identidade', 'ambos', true),
    it('conta_luz', 'Conta de luz', 'ambos', true),
    it('fachada', 'Foto da fachada', 'imagem', true),
    it('padrao', 'Foto do padrão de entrada', 'imagem', true),
    it('disjuntor', 'Foto do disjuntor', 'imagem', true),
    it('medidor', 'Foto do relógio medidor', 'imagem', true),
    it('contrato_assinado', 'Contrato assinado', 'ambos', true),
    it('art', 'ART', 'ambos', true),
    it('projeto', 'Projeto', 'ambos', true),
    it('parecer_acesso', 'Parecer de acesso', 'ambos', true),
    it('obra_pronta', 'Fotos da obra pronta', 'imagem', true, true),
    it('outros', 'Outros documentos', 'ambos', false, true),
  ],
  // Eletroposto: os documentos são por PESSOA e por FINALIDADE (19/10/2026). A CNH de uma pessoa nunca divide item com o
  // comprovante de endereço dela nem com a de outra, e a conta de luz tem três itens (instalação, geradora, beneficiária).
  // As chaves antigas (`documento_titular`, `conta_luz`) ficam: arquivo já enviado continua no lugar. Só mudou o rótulo.
  eletroposto: [
    it('documento_titular', 'CNH ou documento pessoal do comprador', 'ambos', true),
    it('comprovante_endereco_comprador', 'Comprovante de endereço do comprador', 'ambos', false),
    it('documento_cedente', 'CNH ou documento pessoal do cedente (dono do ponto)', 'ambos', false),
    it('comprovante_endereco_cedente', 'Comprovante de endereço do cedente', 'ambos', false),
    it('documento_avalista', 'CNH ou documento pessoal do avalista', 'ambos', false),
    it('comprovante_endereco_avalista', 'Comprovante de endereço do avalista', 'ambos', false),
    it('documento_outra_pessoa', 'Documento de outra pessoa (cônjuge, sócio, representante)', 'ambos', false, true),
    it('documento_imovel', 'Documento do imóvel: matrícula, escritura ou IPTU', 'ambos', false, true),
    it('conta_luz', 'Conta de luz da instalação (ponto do carregador)', 'ambos', true),
    it('conta_luz_geradora', 'Conta de luz da geradora (usina)', 'ambos', false),
    it('conta_luz_beneficiaria', 'Conta de luz que recebe o excedente', 'ambos', false),
    it('foto_local', 'Foto do local', 'imagem', true),
    it('padrao', 'Foto do padrão de entrada', 'imagem', true),
    it('quadro_eletrico', 'Foto do quadro elétrico', 'imagem', true),
    it('contrato_assinado', 'Contrato assinado', 'ambos', true),
    it('procuracao', 'Procuração', 'ambos', false),
    it('anuencia', 'Anuência', 'ambos', false),
    it('vistoria', 'Vistoria', 'ambos', true),
    it('art', 'ART', 'ambos', true),
    it('projeto', 'Projeto', 'ambos', true),
    it('parecer_acesso', 'Parecer de acesso', 'ambos', true),
    it('instalacao', 'Fotos da instalação', 'imagem', true, true),
    // Jornada do eletroposto chave na mão (13/12/2026): a obrigação mora no portão da etapa (`jornadaEletroposto.ts`), não aqui; por isso nenhum é obrigatório.
    // Ficam fora da leitura por IA (`SLOTS_JORNADA_EP`) e do relatório de engenharia (`SLOTS_FORA_DO_RELATORIO`).
    it('nfe', 'NF-e do equipamento', 'ambos', false),
    it('nfse', 'NFS-e da mão de obra', 'ambos', false),
    it('comprovante_parcela1', 'Comprovante da 1ª parcela', 'ambos', false),
    it('pedido_compra', 'Pedido e comprovante da compra', 'ambos', false, true),
    it('fotos_material', 'Fotos do material no local', 'imagem', false, true),
    it('teste_recarga', 'Teste de recarga', 'ambos', false),
    it('termo_entrega', 'Termo de entrega da obra assinado', 'ambos', false),
    it('outros', 'Outros documentos', 'ambos', false, true),
    // Anexador do eletroposto (14/12/2026): a fila de espera dos arquivos subidos sem tipo. A IA sugere, o dono confirma (ou digita o que é) e `mover-lote` leva ao item.
    // Fica fora da leitura por IA, do relatório de engenharia e do portão (`slotsDoRegistro` ignora `a_conferir`).
    it(SLOT_A_CONFERIR, 'Para conferir', 'ambos', false, true),
  ],
  // Venda SOLAR pelo card (20/10/2026). Também por PESSOA e por FINALIDADE. As chaves `documento_titular`, `conta_luz`, `fachada`,
  // `padrao`, `disjuntor` e `medidor` são as mesmas do dossiê da proposta (`documento` do dossiê = `documento_titular` aqui).
  // A conta de luz (`conta_luz`) é a da UNIDADE GERADORA, onde vão as placas; as contas das unidades que recebem o excedente
  // ficam em `conta_luz_beneficiaria` (várias).
  vendasolar: [
    // Os papéis (21/10/2026): o contratante (as chaves `documento_titular` e `comprovante_endereco_comprador` ficam, só mudou o
    // rótulo), o titular da homologação (`documento_titular_uc`, a conta de luz e a usina no nome dele) e o titular do financiamento.
    it('documento_titular', 'CNH ou documento do contratante', 'ambos', true, true),
    it('comprovante_endereco_comprador', 'Comprovante de endereço do contratante', 'ambos', false),
    it('documento_titular_uc', 'CNH ou documento do titular da homologação', 'ambos', false, true),
    it('documento_financiamento', 'CNH ou documento do titular do financiamento', 'ambos', false, true),
    it('comprovante_endereco_financiamento', 'Comprovante de endereço do titular do financiamento', 'ambos', false),
    it('documento_outra_pessoa', 'Documento de outra pessoa (cônjuge, sócio, representante)', 'ambos', false, true),
    it('documento_avalista', 'CNH ou documento pessoal do avalista', 'ambos', false, true),
    it('comprovante_endereco_avalista', 'Comprovante de endereço do avalista', 'ambos', false),
    it('conta_luz', 'Conta de luz da unidade geradora (onde vão as placas)', 'ambos', true),
    it('conta_luz_beneficiaria', 'Conta de luz da unidade que recebe o excedente', 'ambos', false, true),
    it('documento_imovel', 'Documento do imóvel: matrícula, escritura ou IPTU', 'ambos', false, true),
    it('fachada', 'Foto da fachada', 'imagem', true),
    it('padrao', 'Foto do padrão de entrada', 'imagem', true),
    it('disjuntor', 'Foto do disjuntor', 'imagem', true),
    it('medidor', 'Foto do relógio medidor', 'imagem', true),
    // Datasheets (22/10/2026): vão ao Trello e ao relatório de engenharia. Mais de um arquivo: dois modelos de módulo, dois inversores.
    // Obrigatório só pesa no relatório (lista de pendências e o selo "preliminar"); não trava contrato, Trello nem envio.
    it('datasheet_modulo', 'Datasheet dos módulos', 'ambos', true, true),
    it('datasheet_inversor', 'Datasheet do inversor', 'ambos', true, true),
    // KMZ do local (18/11/2026): um arquivo .kmz ou .kml do Google Earth. Fora do relatório e da leitura por IA; sobe ao Trello.
    // Link do endereço (01/12/2026): no lugar do arquivo, aceita o link do Google Maps ou as coordenadas (`RegistroDocs.links`). Conta como feito.
    { ...it('kmz', 'KMZ do local', 'kmz', false), link: true },
    it('contrato_assinado', 'Contrato assinado', 'ambos', true),
    // Contrato feito FORA da plataforma (etapa 1 da Jornada): em vez de gerar o contrato, a pessoa anexa o que já tem (várias páginas ou fotos). Não
    // dá o número da obra (só o assinado dá), não vai ao Trello nem ao relatório final (tem dinheiro) e a IA não o lê nem o classifica.
    it('contrato_externo', 'Contrato feito fora da plataforma', 'ambos', false, true),
    it('procuracao', 'Procuração assinada', 'ambos', true),
    // Orçamento ou proposta (19/11/2026): opcional. Tem valor em dinheiro: fora do relatório e do Trello; a IA lê dele o kit, o valor e o prazo.
    it('orcamento', 'Orçamento ou proposta', 'ambos', false),
    // Etapa 3 da Jornada (fase 1, 05/11/2026): a obrigação mora no portão da etapa, não aqui (o relatório não vira "preliminar").
    it('art', 'ART (documento)', 'ambos', false),
    it('art_comprovante', 'Comprovante de pagamento da ART', 'ambos', false),
    it('projeto_comprovante', 'Comprovante de pagamento do engenheiro', 'ambos', false),
    it('protocolo', 'Print do protocolo na distribuidora', 'ambos', false),
    it('parecer_acesso', 'Parecer de acesso aprovado', 'ambos', false),
    // Jornada, fase 2 (06/11/2026): fotos e documentos das etapas 4 a 8. A obrigação mora no portão da etapa, não aqui.
    it('cert_modulo', 'Certificado de garantia das placas', 'ambos', false, true, 4),
    it('cert_inversor', 'Certificado de garantia do inversor', 'ambos', false, true, 4),
    it('log_documento', 'Documento da carga (canhoto, rastreio ou conhecimento)', 'ambos', false, true, 5),
    it('log_conferencia', 'Foto da conferência da carga', 'imagem', false, true, 5),
    it('log_avaria', 'Foto da avaria', 'imagem', false, true, 5),
    it('log_assinatura', 'Assinatura de quem recebeu a carga', 'imagem', false, true, 5),
    it('obra_foto', 'Fotos da obra', 'imagem', false, true, 6),
    it('ent_vista_geral', 'Vista geral das placas', 'imagem', false, false, 7),
    it('ent_arranjo', 'Arranjo de perto', 'imagem', false, false, 7),
    it('ent_inversor', 'Inversor ligado, com o visor', 'imagem', false, false, 7),
    it('ent_quadro', 'Quadro de proteção', 'imagem', false, false, 7),
    it('ent_aterramento', 'Aterramento', 'imagem', false, false, 7),
    it('ent_padrao', 'Padrão com placa de advertência', 'imagem', false, false, 7),
    it('ent_etiquetas', 'Etiquetas', 'imagem', false, false, 7),
    it('ent_local_limpo', 'Local limpo', 'imagem', false, false, 7),
    it('ent_termo_assinado', 'Termo de entrega assinado na tela', 'imagem', false, false, 7),
    // Álbum opcional da conclusão (até 100 fotos): fora do portão da etapa 7, do Trello e do relatório final.
    it('ent_extra', 'Outras fotos da conclusão', 'imagem', false, true, 7),
    it('lib_pedido', 'Print do pedido de vistoria', 'ambos', false, false, 8),
    it('lib_vistoria', 'Vistoria aprovada', 'ambos', false, false, 8),
    it('lib_medidor', 'Medidor trocado', 'ambos', false, false, 8),
    it('lib_liberacao', 'Liberação da usina', 'ambos', false, false, 8),
    it('lib_exigencia', 'Exigência da Cemig', 'ambos', false, true, 8),
    // Pós-venda (etapa 9, 19/11/2026): print da geração do mês 1 e a primeira conta de luz depois da liberação. Sem portão, fora do Trello e do relatório.
    it('pos_geracao', 'Print da geração do mês 1', 'imagem', false, false, 9),
    it('pos_conta', 'Primeira conta de luz depois da liberação', 'ambos', false, false, 9),
    it('outros', 'Outros documentos', 'ambos', false, true),
    // Anexador (05/12/2026): fila de espera dos arquivos subidos em lote. A IA sugere o item, a pessoa confirma e `mover-lote` leva ao lugar certo.
    it(SLOT_A_CONFERIR, 'Para conferir', 'ambos', false, true),
  ],
  parceiro: CATALOGO_EMPRESA,
  integrador: CATALOGO_EMPRESA,
};

/** Os itens do dossiê eletroposto que só a jornada chave na mão usa (13/12/2026). A IA do cadastro não os lê nem os classifica. */
export const SLOTS_JORNADA_EP: readonly string[] = ['nfe', 'nfse', 'comprovante_parcela1', 'pedido_compra', 'fotos_material', 'teste_recarga', 'termo_entrega'];

/**
 * Slot do dossiê da proposta -> item do catálogo `vendasolar`. Só leitura: o dossiê não migra. O `documento` do dossiê é o
 * "documento com foto do TITULAR DA CONTA" de luz (veja `ARQUIVOS_SOLAR`), que nem sempre é o contratante: vira
 * `documento_titular_uc`, e na leitura por IA só alimenta `tuc_*`.
 */
export const SLOT_DO_DOSSIE_NA_VENDASOLAR: Readonly<Record<string, string>> = {
  documento: 'documento_titular_uc', conta_luz: 'conta_luz', fachada: 'fachada', padrao: 'padrao', disjuntor: 'disjuntor', medidor: 'medidor',
};

/**
 * Itens que NÃO entram no relatório de engenharia (sai para terceiros): documento pessoal do avalista e de outras pessoas e
 * os comprovantes de endereço não servem à engenharia e são dado pessoal de terceiro. Seguem no catálogo e na leitura por IA.
 */
export const SLOTS_FORA_DO_RELATORIO: ReadonlySet<string> = new Set([
  'documento_avalista', 'documento_outra_pessoa',
  'comprovante_endereco_comprador', 'comprovante_endereco_cedente', 'comprovante_endereco_avalista',
  'documento_financiamento', 'comprovante_endereco_financiamento',
  'art_comprovante', 'projeto_comprovante', 'kmz', 'orcamento',
  // Jornada, fase 2: nada das etapas 4 a 8 vai ao relatório de engenharia nem ao Trello.
  'cert_modulo', 'cert_inversor', 'log_documento', 'log_conferencia', 'log_avaria', 'log_assinatura', 'obra_foto', 'ent_vista_geral', 'ent_arranjo', 'ent_inversor', 'ent_quadro', 'ent_aterramento', 'ent_padrao', 'ent_etiquetas', 'ent_local_limpo', 'ent_termo_assinado', 'lib_pedido', 'lib_vistoria', 'lib_medidor', 'lib_liberacao', 'lib_exigencia',
  'ent_extra', 'pos_geracao', 'pos_conta',
  // Jornada do eletroposto: notas, comprovantes e termos têm dinheiro e não servem à engenharia.
  'nfe', 'nfse', 'comprovante_parcela1', 'pedido_compra', 'fotos_material', 'teste_recarga', 'termo_entrega',
  // Anexador: o arquivo que espera confirmação não é documento entregue (nem relatório, nem Trello, nem relatório final).
  SLOT_A_CONFERIR,
]);

/** Os arquivos da venda solar que, ao chegarem, podem fechar o bloco equipamento da etapa 3 (ou dar o número, que o cartão exige) e disparar o Trello automático. */
export const SLOTS_DO_TRELLO_AUTO: readonly string[] = ['datasheet_modulo', 'datasheet_inversor', 'kmz', 'contrato_assinado', 'procuracao'];

/** Itens da venda solar que mostram PREÇO: só quem vê o valor da obra (`podeVerValorDaObra`) lista, abre, envia, move ou remove o arquivo deles. */
export const SLOTS_COM_DINHEIRO: readonly string[] = ['orcamento', 'contrato_externo'];

/**
 * Destinos VIRTUAIS do Anexador (05/12/2026): não são itens do catálogo, porque o arquivo não fica em `docs_cliente`. `caixa` leva o comprovante ao livro da obra
 * (bucket `financeiro-clientes`) e `compra` leva orçamento, pedido ou nota de fornecedor à Compra. Cada um tem rota própria; o `mover-lote` os recusa (`destino_proprio`).
 */
export const DESTINOS_PROPRIOS = ['caixa', 'compra'] as const;
export type DestinoProprio = typeof DESTINOS_PROPRIOS[number];
export const ehDestinoProprio = (x: unknown): x is DestinoProprio => x === 'caixa' || x === 'compra';   // o contrato feito fora da plataforma tem o preço; o `contrato_assinado` segue livre (como era)

export const itemDoCatalogo =(linha: Linha, chave: unknown): ItemDoc | null =>
  typeof chave === 'string' ? (CATALOGO[linha].find((x) => x.chave === chave) ?? null) : null;

/** O mime serve para o item? (a lista geral é a do bucket; o item restringe a imagem ou a PDF) */
export function mimeServeAoItem(item: ItemDoc, mime: string): boolean {
  if (mime === MIME_XML) return item.chave === SLOT_A_CONFERIR;   // XML de nota: só no lugar de espera
  if (item.aceita === 'kmz') return MIMES_KMZ.includes(mime);   // KMZ/KML: só neste item, e este item não aceita mais nada
  if (!MIMES_ACEITOS.includes(mime)) return false;
  if (item.aceita === 'ambos') return true;
  return item.aceita === 'pdf' ? mime === 'application/pdf' : mime !== 'application/pdf';
}

export const normalizarMime = (m: unknown): string => String(m ?? '').split(';')[0].trim().toLowerCase();

// ── Código, chave e caminho ──────────────────────────────────────────────────

const UUID_PARCEIRO = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const RE_CODIGO_PARCEIRO = new RegExp(`^${UUID_PARCEIRO}$`);

/**
 * Código na forma em que a chave e o caminho o guardam: SÓ DÍGITOS (menos `parceiro`). Solar: `#57`, `57` e `0057` são a mesma venda
 * (`0057`). Eletroposto: o id do card, sem zero à esquerda. Parceiro: o UUID da empresa, em minúsculas. Integrador: o id da linha
 * do quiz (número). null = formato inválido.
 */
export function codigoDeRota(linha: Linha, bruto: unknown): string | null {
  const t = String(bruto ?? '').trim();
  if (linha === 'parceiro') return RE_CODIGO_PARCEIRO.test(t.toLowerCase()) ? t.toLowerCase() : null;
  if (linha === 'solar') {
    if (!/^#?\d{1,6}$/.test(t)) return null;
    const n = Number(t.replace('#', ''));
    return n > 0 ? codigoCanonico(t).replace(/\D/g, '') : null;
  }
  // Eletroposto e vendasolar: o id do card. Integrador: o id da linha de `eletroposto_parceria`. Sem zero à esquerda.
  if (!/^\d{1,12}$/.test(t) || Number(t) <= 0) return null;
  return String(Number(t));
}

export const PREFIXO_DOCS = 'docs_cliente:';
export const chaveDocs = (linha: Linha, codigo: string): string => `${PREFIXO_DOCS}${linha}:${codigo}`;

export function novoCaminho(linha: Linha, codigo: string, mime: string): string {
  return `${linha}/${codigo}/${crypto.randomUUID()}.${EXT_POR_MIME[mime] ?? 'bin'}`;
}

// A pasta do meio é só UUID em `parceiro` e só dígitos nas outras linhas: nunca trocados.
const RE_CAMINHO = new RegExp(`^(?:(solar|eletroposto|vendasolar|integrador)/(\\d{1,12})|(parceiro)/(${UUID_PARCEIRO}))/(${UUID_PARCEIRO})\\.(jpg|png|webp|pdf|kmz|kml|xml)$`);

/** O caminho INTEIRO tem que casar o formato que o servidor gera. Qualquer outra coisa (`..`, barra extra, outra extensão) é null. */
export function lerCaminho(caminho: unknown): { linha: Linha; codigo: string; uuid: string; ext: string; mime: string } | null {
  if (typeof caminho !== 'string' || caminho.length > 120) return null;
  const m = RE_CAMINHO.exec(caminho);
  if (!m) return null;
  const [linha, codigo, uuid, ext] = [m[1] ?? m[3], m[2] ?? m[4], m[5], m[6]];
  const mime = Object.entries(EXT_POR_MIME).find(([, e]) => e === ext)?.[0] ?? '';
  return { linha: linha as Linha, codigo, uuid, ext, mime };
}

// ── Metadados ────────────────────────────────────────────────────────────────

/**
 * O palpite da IA para um arquivo de `a_conferir` (Anexador). `slot` null = a IA não soube dizer (ou o arquivo não coube na leitura): o `motivo` explica.
 * Nunca guarda nome de arquivo, dado pessoal nem texto livre da IA (a chave pública do banco LÊ esta tabela): o `motivo` é um CÓDIGO de um enum fechado
 * (`MOTIVOS_SUGESTAO`). Só vive enquanto o arquivo espera: quem move o arquivo de lugar perde a sugestão.
 */
export type ConfiancaSugestao = 'alta' | 'media' | 'baixa';
/** `ok` = a IA escolheu um item; `nao_sei` = a IA não soube; `grande` = arquivo grande demais para ler; `resposta_invalida` = a IA respondeu torto, recusou ou estourou o limite; `obra_fechada` = a obra não aceita leitura (nunca é gravado). */
export const MOTIVOS_SUGESTAO = ['ok', 'nao_sei', 'grande', 'resposta_invalida', 'obra_fechada'] as const;
export type MotivoSugestao = typeof MOTIVOS_SUGESTAO[number];
export interface SugestaoDoc { slot: string | null; confianca: ConfiancaSugestao; motivo: MotivoSugestao; em: string }
/**
 * Anexador (05/12/2026): o arquivo de `a_conferir` que já foi levado a um destino que mora FORA de `docs_cliente`. `caixa`: `arquivo_path` é a cópia no bucket
 * `financeiro-clientes` (a leitura da IA fica ao lado, em `<path>.ia.json`; nada de texto livre aqui). `compra`: marca de "em andamento" (sem caminho) enquanto a Compra
 * lê e grava o arquivo; some quando o arquivo sai da espera. Só vive enquanto o arquivo espera: quem move ou remove o arquivo perde o `encaminhado`.
 */
export interface EncaminhadoDoc { destino: DestinoProprio; arquivo_path?: string; em: string }
export interface ArquivoDoc { id: string; slot: string; caminho: string; mime: string; bytes: number; em: string; por: string; sugestao?: SugestaoDoc; encaminhado?: EncaminhadoDoc }
export interface VinculoDoc { proposta: string; por: string; em: string }
export interface TrilhaDoc { em: string; por: string; acao: 'anexou' | 'removeu' | 'vinculou' | 'moveu'; slot?: string; proposta?: string }
/** `apagados`: caminhos já removidos. O token de envio vale 2 h, então o mesmo caminho poderia ser reenviado e registrado depois do DELETE. */
/** Link do endereço guardado no lugar do arquivo (só item com `link: true`): a URL como veio, ou a do Google Maps montada das coordenadas. */
export interface LinkDoc { url: string; em: string; por?: string }
/** `links`: slot -> link (01/12/2026). Só slots cujo item aceita link; o slot com link conta como preenchido (`slotsDoRegistro`). */
export interface RegistroDocs { arquivos: ArquivoDoc[]; vinculo?: VinculoDoc; alteracoes: TrilhaDoc[]; apagados: string[]; links?: Record<string, LinkDoc> }

const MAX_APAGADOS = 200;
export const registroDocsVazio = (): RegistroDocs => ({ arquivos: [], alteracoes: [], apagados: [] });

const txt = (x: unknown): string => (typeof x === 'string' ? x : '');

/** A sugestão do Anexador como veio do banco (pode vir torta): só as 4 chaves conhecidas; confiança fora da lista vira 'baixa'; `motivo` fora do enum (texto livre gravado antes) é descartado e vira `ok` (com item) ou `nao_sei` (sem item). */
function lerSugestao(v: unknown): SugestaoDoc | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const x = v as Record<string, unknown>;
  if (x.slot !== null && typeof x.slot !== 'string') return null;
  const confianca: ConfiancaSugestao = x.confianca === 'alta' || x.confianca === 'media' ? x.confianca : 'baixa';
  const motivo: MotivoSugestao = (MOTIVOS_SUGESTAO as readonly unknown[]).includes(x.motivo) ? x.motivo as MotivoSugestao : (x.slot ? 'ok' : 'nao_sei');
  return { slot: x.slot as string | null, confianca, motivo, em: txt(x.em) };
}

const RE_ARQUIVO_FIN = /^fin\/\d{1,12}\/\d{6}\/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/;
/** O `encaminhado` como veio do banco: destino do enum e, no `caixa`, o caminho do formato que o servidor gera (senão é descartado). */
function lerEncaminhado(v: unknown): EncaminhadoDoc | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const x = v as Record<string, unknown>;
  if (!ehDestinoProprio(x.destino)) return null;
  if (x.destino === 'caixa') return typeof x.arquivo_path === 'string' && RE_ARQUIVO_FIN.test(x.arquivo_path) ? { destino: 'caixa', arquivo_path: x.arquivo_path, em: txt(x.em) } : null;
  return { destino: 'compra', em: txt(x.em) };
}

/** Normaliza o `value` do banco (pode vir torto). Só entram as chaves conhecidas: nome de arquivo que alguém gravou por fora não passa. */
export function lerRegistroDocs(value: unknown): RegistroDocs {
  const v = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const r = registroDocsVazio();
  if (Array.isArray(v.arquivos)) {
    for (const a of v.arquivos) {
      if (!a || typeof a !== 'object') continue;
      const x = a as Record<string, unknown>;
      if (!lerCaminho(x.caminho) || typeof x.id !== 'string' || !x.id || typeof x.slot !== 'string') continue;
      const bytes = typeof x.bytes === 'number' && Number.isFinite(x.bytes) ? x.bytes : 0;
      const sug = lerSugestao(x.sugestao);
      const enc = x.slot === SLOT_A_CONFERIR ? lerEncaminhado(x.encaminhado) : null;
      r.arquivos.push({ id: x.id, slot: x.slot, caminho: x.caminho as string, mime: txt(x.mime), bytes, em: txt(x.em), por: txt(x.por), ...(sug ? { sugestao: sug } : {}), ...(enc ? { encaminhado: enc } : {}) });
    }
  }
  if (Array.isArray(v.apagados)) {
    for (const c of v.apagados) if (typeof c === 'string' && lerCaminho(c)) r.apagados.push(c);
    r.apagados = r.apagados.slice(-MAX_APAGADOS);
  }
  if (v.vinculo && typeof v.vinculo === 'object') {
    const x = v.vinculo as Record<string, unknown>;
    if (typeof x.proposta === 'string' && x.proposta) r.vinculo = { proposta: x.proposta, por: txt(x.por), em: txt(x.em) };
  }
  if (Array.isArray(v.alteracoes)) {
    for (const a of v.alteracoes) {
      if (!a || typeof a !== 'object') continue;
      const x = a as Record<string, unknown>;
      if (x.acao !== 'anexou' && x.acao !== 'removeu' && x.acao !== 'vinculou' && x.acao !== 'moveu') continue;
      const t: TrilhaDoc = { em: txt(x.em), por: txt(x.por), acao: x.acao };
      if (typeof x.slot === 'string') t.slot = x.slot;
      if (typeof x.proposta === 'string') t.proposta = x.proposta;
      r.alteracoes.push(t);
    }
  }
  // Links: só slot de item que aceita link (em qualquer linha) e URL http(s) válida. Entrada torta é descartada.
  if (v.links && typeof v.links === 'object' && !Array.isArray(v.links)) {
    const links: Record<string, LinkDoc> = {};
    for (const [slot, l] of Object.entries(v.links as Record<string, unknown>)) {
      if (!slotAceitaLink(slot) || !l || typeof l !== 'object' || Array.isArray(l)) continue;
      const x = l as Record<string, unknown>;
      if (typeof x.url !== 'string' || !linkLegivel(x.url)) continue;
      const doc: LinkDoc = { url: x.url, em: txt(x.em) };
      if (typeof x.por === 'string' && x.por) doc.por = x.por;
      links[slot] = doc;
    }
    if (Object.keys(links).length) r.links = links;
  }
  return r;
}

// ── Link do endereço (01/12/2026) ────────────────────────────────────────────

/** O slot é de um item (de qualquer linha) que aceita link no lugar do arquivo. */
export const slotAceitaLink = (slot: string): boolean =>
  (Object.values(CATALOGO) as Array<readonly ItemDoc[]>).some((l) => l.some((i) => i.chave === slot && i.link === true));

/** Slots preenchidos do registro: os que têm arquivo e os que têm link. É o que conta como "item feito". */
export function slotsDoRegistro(reg: Pick<RegistroDocs, 'arquivos' | 'links'>): Set<string> {
  // `a_conferir` é fila de espera (Anexador): arquivo lá não faz o item "feito" nem entra em portão, progresso ou cobrança.
  const s = new Set(reg.arquivos.filter((a) => a.slot !== SLOT_A_CONFERIR).map((a) => a.slot));
  for (const k of Object.keys(reg.links ?? {})) s.add(k);
  return s;
}

const LIMITE_LINK = 2000;
/**
 * Dois tetos para o texto colado, porque o PUT aceita corpo de até 10 MB e a análise não pode virar custo de CPU:
 * BRUTO (16000), conferido antes de qualquer limpeza (os `replace` de tabs e invisíveis também custam em texto enorme), e COLADO (4000, 2 x o
 * limite do link), conferido depois de tirar tabs, invisíveis e espaços das pontas.
 */
const LIMITE_TEXTO_COLADO = 4000;
const LIMITE_TEXTO_BRUTO = 4 * LIMITE_TEXTO_COLADO;
export const MSG_LINK_INVALIDO = 'Cole o link do Google Maps ou as coordenadas (ex.: -18.9186, -48.2772).';
export const MSG_LINK_GRANDE = 'O link é grande demais (máximo 2000 caracteres). Cole o link curto do Google Maps (Compartilhar > Copiar link).';

/** Host que é IP (v4 ou v6) ou localhost: nunca é link de mapa. (`new URL` já converte hosts numéricos como 2130706433 em IPv4 com pontos.) */
const hostEhIpOuLocal = (h: string): boolean =>
  h.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h === 'localhost' || h.endsWith('.localhost');

/** Analisa uma URL já isolada: devolve o `href` (esquema em minúsculas) ou o motivo da recusa. */
function analisarUrl(t: string): { ok: true; href: string } | { ok: false; grande: boolean } {
  if (!t || /\s/.test(t)) return { ok: false, grande: false };
  if (t.length > LIMITE_LINK) return { ok: false, grande: true };
  try {
    const u = new URL(t);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, grande: false };
    if (u.username || u.password) return { ok: false, grande: false };
    const h = u.hostname;
    if (!h.includes('.') || h.startsWith('.') || h.endsWith('.') || hostEhIpOuLocal(h)) return { ok: false, grande: false };
    if (u.href.length > LIMITE_LINK) return { ok: false, grande: true };
    if (!linkLegivel(u.href)) return { ok: false, grande: false };   // o que a gravação aceita tem que sobreviver à leitura (ex.: IDN 'xn-ü' vira um punycode que o `new URL` não relê)
    return { ok: true, href: u.href };
  } catch { return { ok: false, grande: false }; }
}

/**
 * LEITURA do registro (`lerRegistroDocs`): o critério frouxo do #175 (http/https, host com ponto, o tamanho do texto como foi gravado, sem espaço).
 * As regras mais duras (IP, localhost, usuário/senha, href normalizado e seu tamanho) valem só na GRAVAÇÃO (`normalizarLinkLocal`): link que o
 * #175 já gravou nunca some do cliente por regra nova.
 */
function linkLegivel(t: string): boolean {
  if (!t || t.length > LIMITE_LINK || /\s/.test(t)) return false;
  try {
    const u = new URL(t);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.includes('.') && !u.hostname.startsWith('.') && !u.hostname.endsWith('.');
  } catch { return false; }
}

/** Domínios de mapa que a pessoa costuma colar sem o `https://`. */
const RE_MAPAS_SEM_ESQUEMA = /^(maps\.app\.goo\.gl\/|goo\.gl\/maps\/|g\.co\/kgs\/|(www\.)?google\.(com|com\.br)\/maps|maps\.google\.[a-z]{2,3}(\.[a-z]{2})?[/?]|(www\.)?waze\.com\/ul|ul\.waze\.com\/|maps\.apple\.com\/)/i;
export const MSG_LINK_ESPACOS = 'Não consegui separar o link do texto. Cole só o link do Google Maps (Compartilhar > Copiar link).';

/** Caracteres invisíveis e de controle que vêm junto de um link copiado: hífen suave, largura zero, marcas de direção, U+2060 a U+2064, U+2066 a U+2069, BOM e controles. */
const RE_INVISIVEIS = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u0000-\u001F\u007F]/g;

/** Sinais tipográficos que colam no fim do link vindo de uma frase: aspas curvas, aspas angulares e reticências. (Dentro do link virariam %E2%80%9D etc. e o link curto morre.) */
const SINAIS_FINAIS = '.,;:!?\'">\u201C\u201D\u2018\u2019\u00AB\u00BB\u2026';
/** Um ponto de código de emoji (pictograma, tom de pele, bandeira, seletor de emoji). */
const RE_EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F]$/u;

/**
 * Tira o que cola no fim do link quando ele vem numa frase: . , ; : ! ? ' " > aspas curvas, aspas angulares, reticências e emoji sempre; `)` e `]` só quando há mais
 * fechamentos do que aberturas daquele tipo no próprio link (assim `.../Foo_(bar)` e `.../Foo+(Loja)` ficam intactos e `(veja https://x.y/z)`
 * perde o `)`). Custo linear: conta aberturas e fechamentos uma vez e corta pelo fim com contadores (nada de recontar o texto a cada corte).
 */
function cortarPontuacao(c: string): string {
  let pa = 0, pf = 0, ca = 0, cf = 0;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (ch === '(') pa++; else if (ch === ')') pf++; else if (ch === '[') ca++; else if (ch === ']') cf++;
  }
  let fim = c.length;
  while (fim > 0) {
    const ult = c[fim - 1];
    if (SINAIS_FINAIS.includes(ult)) { fim--; continue; }
    if (ult === ')' && pf > pa) { pf--; fim--; continue; }
    if (ult === ']' && cf > ca) { cf--; fim--; continue; }
    const lo = c.charCodeAt(fim - 1);
    const par = fim >= 2 && lo >= 0xDC00 && lo <= 0xDFFF && c.charCodeAt(fim - 2) >= 0xD800 && c.charCodeAt(fim - 2) <= 0xDBFF;
    const n = par ? 2 : 1;
    if (RE_EMOJI.test(c.slice(fim - n, fim))) { fim -= n; continue; }
    break;
  }
  return c.slice(0, fim);
}

const RE_HOST_GOOGLE = /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/;
const RE_HOST_MAPS_GOOGLE = /^maps\.google\.[a-z]{2,3}(\.[a-z]{2})?$/;

/** O link é de mapa (Google Maps, curto do Google, Waze, Apple Maps)? Quando o texto traz dois links, vale o primeiro que for. O host é conferido inteiro (`maps.google.com.evil.com` não é). */
function ehLinkDeMapa(c: string): boolean {
  try {
    const u = new URL(c); const h = u.hostname.toLowerCase(); const p = u.pathname.toLowerCase();
    return h === 'maps.app.goo.gl' || (h === 'goo.gl' && p.startsWith('/maps')) || (RE_HOST_GOOGLE.test(h) && p.startsWith('/maps'))
      || RE_HOST_MAPS_GOOGLE.test(h) || (h === 'g.co' && p.startsWith('/kgs')) || h === 'waze.com' || h === 'www.waze.com' || h === 'ul.waze.com' || h === 'maps.apple.com';
  } catch { return false; }
}

/** Sobrou, depois do link, algo além de pontuação e espaço? */
const sobraTexto = (resto: string): boolean =>
  resto.replace(/[\s.,;:!?)\]>'"\u201C\u201D\u2018\u2019\u00AB\u00BB\u2026\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F]+/gu, '') !== '';

/**
 * O que a pessoa colou no lugar do KMZ: URL http(s) (Google Maps longo, `maps.app.goo.gl` curto ou outro), ou coordenadas "lat, lng"
 * (vírgula, ponto e vírgula ou espaço), com 4 casas decimais ou mais nas duas, que viram o link do Google Maps.
 * Tolera: caracteres invisíveis e de controle; link no meio de um texto (vale o primeiro link de mapa, ou o primeiro link, sem a pontuação
 * final); domínio de mapa sem `https://`. Texto DEPOIS do último link (ou espaço dentro do endereço, que o parte em dois) é recusado, com um link ou com vários; texto antes do link é aceito; com 2 ou mais links o texto entre eles não é conferido.
 * Guarda `new URL(t).href` (esquema em minúsculas). Recusa usuário/senha na URL, host IP e localhost. Link com mais de 2000 caracteres
 * (ou texto colado com mais de 16000 caracteres brutos, ou 4000 depois da limpeza) tem mensagem própria. Qualquer outra coisa é recusada com a mensagem que diz o que colar (nunca em silêncio).
 */
export function normalizarLinkLocal(texto: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof texto === 'string' && texto.length > LIMITE_TEXTO_BRUTO) return { ok: false, error: MSG_LINK_GRANDE };
  const t = typeof texto === 'string' ? texto.replace(/[\t\r\n]+/g, ' ').replace(RE_INVISIVEIS, '').trim() : '';
  if (!t) return { ok: false, error: MSG_LINK_INVALIDO };
  if (t.length > LIMITE_TEXTO_COLADO) return { ok: false, error: MSG_LINK_GRANDE };
  const achados = [...t.matchAll(/https?:\/\/\S+/gi)];
  let candidato: string | null = null;
  if (achados.length) {
    // Texto DEPOIS do último link (qualquer número de links) é recusado; o texto ENTRE links não é conferido.
    const ult = achados[achados.length - 1];
    if (sobraTexto(t.slice((ult.index ?? 0) + ult[0].length))) return { ok: false, error: MSG_LINK_ESPACOS };
    const limpos = achados.map((m) => cortarPontuacao(m[0]));
    candidato = limpos.find(ehLinkDeMapa) ?? limpos[0];
  } else if (RE_MAPAS_SEM_ESQUEMA.test(t)) {
    const token = t.split(/\s+/)[0];
    if (sobraTexto(t.slice(token.length))) return { ok: false, error: MSG_LINK_ESPACOS };
    candidato = `https://${cortarPontuacao(token)}`;
  }
  if (candidato) {
    const a = analisarUrl(candidato);
    if (a.ok) return { ok: true, url: a.href };
    return { ok: false, error: a.grande ? MSG_LINK_GRANDE : MSG_LINK_INVALIDO };
  }
  if (t.length > 80) return { ok: false, error: MSG_LINK_INVALIDO };
  // Coordenadas: as duas com ao menos 4 casas decimais (ponto ou vírgula decimal).
  const numeros = t.match(/[+-]?\d{1,3}(?:[.,]\d+)?/g) ?? [];
  if (numeros.length !== 2 || numeros.some((n) => !/[.,]\d{4,}$/.test(n))) return { ok: false, error: MSG_LINK_INVALIDO };
  const c = lerCoordenadas(t);
  if (!c.ok) return { ok: false, error: MSG_LINK_INVALIDO };
  const f = (n: number): string => String(Math.round(n * 1e6) / 1e6);
  return { ok: true, url: `https://www.google.com/maps?q=${f(c.lat)},${f(c.lon)}` };
}

/** Grava (ou troca) o link do slot. A trilha registra "anexou" com o slot, como o arquivo. */
export function comLink(reg: RegistroDocs, slot: string, url: string, por: string, em: string): RegistroDocs {
  return {
    ...reg,
    links: { ...(reg.links ?? {}), [slot]: { url, em, ...(por ? { por } : {}) } },
    alteracoes: cortaTrilha([...reg.alteracoes, { em, por, acao: 'anexou', slot }]),
  };
}
/** Tira o link do slot (sem link: devolve o mesmo registro). */
export function semLink(reg: RegistroDocs, slot: string, por: string, em: string): RegistroDocs {
  if (!reg.links?.[slot]) return reg;
  const links = { ...reg.links };
  delete links[slot];
  const { links: _antigo, ...resto } = reg;
  return {
    ...resto,
    ...(Object.keys(links).length ? { links } : {}),
    alteracoes: cortaTrilha([...reg.alteracoes, { em, por, acao: 'removeu', slot }]),
  };
}

const cortaTrilha = (t: TrilhaDoc[]): TrilhaDoc[] => t.slice(-MAX_TRILHA);

export function comArquivo(reg: RegistroDocs, a: ArquivoDoc): RegistroDocs {
  return {
    ...reg,
    arquivos: [...reg.arquivos, a],
    alteracoes: cortaTrilha([...reg.alteracoes, { em: a.em, por: a.por, acao: 'anexou', slot: a.slot }]),
  };
}
export function semArquivo(reg: RegistroDocs, id: string, por: string, em: string): RegistroDocs {
  const a = reg.arquivos.find((x) => x.id === id);
  return {
    ...reg,
    arquivos: reg.arquivos.filter((x) => x.id !== id),
    apagados: a ? [...reg.apagados.filter((c) => c !== a.caminho), a.caminho].slice(-MAX_APAGADOS) : reg.apagados,
    alteracoes: cortaTrilha([...reg.alteracoes, { em, por, acao: 'removeu', ...(a ? { slot: a.slot } : {}) }]),
  };
}
/** O arquivo sem o que o Anexador guarda enquanto ele espera em `a_conferir`: a sugestão e o `encaminhado` (nenhum dos dois vale fora da espera). */
export function semSugestao(a: ArquivoDoc): ArquivoDoc {
  if (!a.sugestao && !a.encaminhado) return a;
  const { sugestao: _s, encaminhado: _e, ...resto } = a;
  return resto;
}
/** O arquivo de `a_conferir` com o `encaminhado` gravado (ou tirado, com `null`). Não mexe em mais nada. */
export function comEncaminhado(reg: RegistroDocs, id: string, enc: EncaminhadoDoc | null): RegistroDocs {
  return {
    ...reg,
    arquivos: reg.arquivos.map((x) => {
      if (x.id !== id || x.slot !== SLOT_A_CONFERIR) return x;
      const { encaminhado: _e, ...resto } = x;
      return enc ? { ...resto, encaminhado: enc } : resto;
    }),
  };
}
/** Muda o arquivo de item. Só metadado: o caminho no bucket não tem o item. A trilha guarda o item NOVO, nunca rótulo nem nome. */
export function comArquivoMovido(reg: RegistroDocs, id: string, slot: string, por: string, em: string): RegistroDocs {
  return {
    ...reg,
    arquivos: reg.arquivos.map((x) => (x.id === id ? semSugestao({ ...x, slot }) : x)),
    alteracoes: cortaTrilha([...reg.alteracoes, { em, por, acao: 'moveu', slot }]),
  };
}
/**
 * Troca dois arquivos de item NUM só registro (atômico: quem grava, grava os dois). `idA` vai para o item de `idB` e `idB` para o
 * de `idA`. A trilha guarda só os itens novos, nunca rótulo nem nome.
 */
export function comArquivosTrocados(reg: RegistroDocs, idA: string, idB: string, por: string, em: string): RegistroDocs {
  const a = reg.arquivos.find((x) => x.id === idA);
  const b = reg.arquivos.find((x) => x.id === idB);
  if (!a || !b) return reg;
  return {
    ...reg,
    arquivos: reg.arquivos.map((x) => (x.id === idA ? semSugestao({ ...x, slot: b.slot }) : x.id === idB ? semSugestao({ ...x, slot: a.slot }) : x)),
    alteracoes: cortaTrilha([...reg.alteracoes, { em, por, acao: 'moveu', slot: b.slot }, { em, por, acao: 'moveu', slot: a.slot }]),
  };
}
/** Por que `a` NÃO cabe no item `item` (null = cabe). O próprio arquivo não conta nos tetos: mover não aumenta o total. */
export function motivoSemEspacoParaMover(reg: RegistroDocs, id: string, item: ItemDoc, linha?: string): ReturnType<typeof motivoSemEspaco> {
  return motivoSemEspaco({ ...reg, arquivos: reg.arquivos.filter((x) => x.id !== id) }, item, linha);
}
export function comVinculo(reg: RegistroDocs, proposta: string, por: string, em: string): RegistroDocs {
  return {
    ...reg,
    vinculo: { proposta, por, em },
    alteracoes: cortaTrilha([...reg.alteracoes, { em, por, acao: 'vinculou', proposta }]),
  };
}

/** Quantos arquivos o item comporta: 1 nos de um arquivo só, 40 nos que aceitam vários, e o `outros` até o teto da venda. */
export function limiteDoItem(item: ItemDoc): number {
  if (!item.varios) return 1;
  if (item.chave === 'obra_foto') return LIMITE_ALBUM;
  if (item.chave === 'ent_extra') return LIMITE_ALBUM_CONCLUSAO;
  if (item.chave === SLOT_A_CONFERIR) return MAX_A_CONFERIR;
  return item.chave === 'outros' ? LIMITES.outros : LIMITES.porItem;
}

/** Por que um arquivo novo NÃO cabe (null = cabe). Item de um só arquivo ocupado, teto por item e teto por venda. */
export function motivoSemEspaco(reg: RegistroDocs, item: ItemDoc, linha?: string): 'slot_ocupado' | 'muitos_no_item' | 'muitos_na_venda' | null {
  const teto = tetoDaVenda(linha);
  const doItem = reg.arquivos.filter((a) => a.slot === item.chave).length;
  if (!item.varios && doItem >= 1) return 'slot_ocupado';
  // O `outros` tem o mesmo teto da venda: quando enche, o motivo que vale é o da venda.
  if (item.varios && limiteDoItem(item) < teto && doItem >= limiteDoItem(item)) return 'muitos_no_item';
  if (reg.arquivos.length >= teto) return 'muitos_na_venda';
  return null;
}

// ── Nome parecido (sugestão de proposta) ─────────────────────────────────────

// Palavra de até 3 letras (de, da, do, dos, das, e, "ana") não identifica ninguém: fica fora do casamento.
const tokens = (nome: string): string[] => nome.split(' ').filter((t) => t.length >= 4);

/**
 * `a` e `b` já normalizados (sem acento, minúsculos). Iguais; um nome de 2 palavras ou mais dentro do outro; ou ao menos
 * 2 palavras significativas em comum. Nome de uma palavra só ("silva") nunca casa com um nome maior.
 * Isto é só SUGESTÃO: o nome do cliente é editável pelo consultor, então não vale como permissão (veja a rota).
 */
export function nomesParecidos(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [curto, longo] = a.length <= b.length ? [a, b] : [b, a];
  if (curto.split(' ').length >= 2 && curto.length >= 5 && ` ${longo} `.includes(` ${curto} `)) return true;
  const tb = tokens(b);
  return tokens(a).filter((t) => tb.includes(t)).length >= 2;
}

/**
 * KML de verdade: depois do BOM, dos espaços, do prólogo <?xml ... ?> e de comentários, a RAIZ é <kml (nada de DOCTYPE nem de outra raiz).
 * Recusa <script em qualquer ponto do texto recebido (a rota passa o arquivo inteiro) e raiz/namespace XHTML; <html dentro de <description> passa.
 */
export function kmlValido(texto: string): boolean {
  let t = texto.replace(/^\uFEFF/, '');
  for (;;) {
    t = t.trimStart();
    if (t.startsWith('<?')) { const f = t.indexOf('?>'); if (f < 0) return false; t = t.slice(f + 2); continue; }
    if (t.startsWith('<!--')) { const f = t.indexOf('-->'); if (f < 0) return false; t = t.slice(f + 3); continue; }
    break;
  }
  if (!/^<kml[\s>/]/.test(t)) return false;
  // O HTML dentro de <description> (CDATA do Google Earth) é normal e o link sai como download: só <script (em qualquer ponto) e a raiz em XHTML são recusados.
  const raiz = t.slice(0, t.indexOf('>') + 1);
  return !/<\s*script\b/i.test(t) && !/xhtml/i.test(raiz);
}

/** Este tipo precisa do arquivo INTEIRO para conferir a assinatura (o KML é texto: o perigo pode estar em qualquer ponto). */
export const assinaturaPedeArquivoInteiro = (mime: string): boolean => mime === 'application/vnd.google-earth.kml+xml';

/** A assinatura (primeiros bytes) do arquivo bate com o tipo? JPEG FF D8 FF, PNG 89 50 4E 47, WebP RIFF....WEBP, PDF %PDF. */
export function assinaturaBate(mime: string, b: Uint8Array): boolean {
  const ascii = (de: number, n: number): string => Buffer.from(b.subarray(de, de + n)).toString('latin1');
  switch (mime) {
    case 'image/jpeg': return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/png': return b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    case 'image/webp': return b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP';
    case 'application/pdf': return b.length >= 4 && ascii(0, 4) === '%PDF';
    // KMZ é um ZIP (PK 03 04); KML é XML (com ou sem BOM e espaços antes de `<?xml` ou `<kml`).
    // XML: pula o BOM UTF-8 e os brancos; o primeiro byte que sobra tem de ser `<` (o conteúdo de verdade é conferido por `lerNfeXml` na Compra).
    case MIME_XML: {
      let k = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
      while (k < b.length && (b[k] === 0x20 || b[k] === 0x09 || b[k] === 0x0a || b[k] === 0x0d)) k++;
      return k < b.length && b[k] === 0x3c;
    }
    case 'application/vnd.google-earth.kmz': return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    case 'application/vnd.google-earth.kml+xml': return kmlValido(Buffer.from(b).toString('utf8'));
    default: return false;
  }
}

// ── Relatório de homologação ─────────────────────────────────────────────────
//
// O relatório é o pacote que a empresa manda à engenharia parceira para HOMOLOGAR o projeto (21/10/2026). Segue o formulário
// "Novo projeto" da engenharia, na mesma ordem e com os mesmos nomes:
//   1. Informações da concessionária   2. Informações do cliente   3. Informações da instalação
//   4. Especificações do projeto       5. Documentos complementares
// NUNCA leva valor, preço, sinal, forma de pagamento, banco, consultor, modelo da venda, datas de venda ou de contrato, etapa
// ou trilha da obra. Cada seção sai de uma lista ESCRITA de campos (nada herdado de grupo de coluna), então coluna nova da
// ficha não vaza para a engenharia.

export interface CampoRel { rotulo: string; valor: string }
export interface SecaoRel { numero: number; titulo: string; campos: CampoRel[] }

export const TITULOS_SECAO: Readonly<Record<number, string>> = {
  1: 'Informações da concessionária',
  2: 'Informações do cliente',
  3: 'Informações da instalação (unidade consumidora/geradora)',
  4: 'Especificações do projeto',
  5: 'Documentos complementares',
};

function formatoTelefone(d: string): string {
  const s = d.replace(/\D/g, '');
  const n = s.startsWith('55') && s.length > 11 ? s.slice(2) : s;
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return s;
}

/** Valor da célula como texto de relatório. Vazio devolve ''. */
export function textoDoValor(col: Coluna, v: Valor | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  if (col.tipo === 'data' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return isoParaBR(v);
  if (col.tipo === 'telefone') return formatoTelefone(String(v));
  return typeof v === 'number' ? String(v).replace('.', ',') : String(v);
}

const ROTULO_MODALIDADE: Readonly<Record<string, string>> = {
  autoconsumo_local: 'Autoconsumo local', autoconsumo_remoto: 'Autoconsumo remoto',
  geracao_compartilhada: 'Geração compartilhada', multiplas_ucs: 'Várias unidades do mesmo titular',
};
const ROTULO_FORNECIMENTO: Readonly<Record<string, string>> = { monofasico: 'Monofásico', bifasico: 'Bifásico', trifasico: 'Trifásico' };

export interface BeneficiariaRel { n: number; uc: string; titular: string; documento: string; endereco: string; pct: string }
export interface RateioRel { modalidade: string; geradoraPct: string; beneficiarias: BeneficiariaRel[] }

/** Tudo que o relatório diz do projeto, já em texto. Cada linha (eletroposto, venda solar, solar da planilha) monta o seu. */
export interface DadosHomologacao {
  uf: string;
  concessionaria: string;
  tipo: 'PF' | 'PJ' | '';
  documento: string;
  nome: string;
  enderecoPonto: string;
  unidade: string;
  titularConta: string;
  /** null = não dá para saber (sem titular da conta e sem decisão no cadastro). */
  trocarTitularidade: boolean | null;
  disjuntorTipo: string;
  disjuntorA: string;
  /** O que o cadastro guardou ("latitude, longitude"); o relatório separa e valida. */
  coordenadas: string;
  trifasico: string;
  rateio: RateioRel | null;
  potencia: CampoRel;
  especificacoes: CampoRel[];
  materiais: string;
  /** Venda solar: a homologação fica com OUTRA pessoa (o cliente da seção 2 é ela, e o documento com foto é o dela). */
  homologacaoOutra?: boolean;
}

/** Texto livre que sai para a engenharia sem nada que pareça dinheiro (números e quantidades não passam por aqui). */
function limparTextos(d: DadosHomologacao): DadosHomologacao {
  return {
    ...d,
    // Nome, endereço e titular só perdem o que é claramente dinheiro; a regra larga é para o texto livre (materiais e especificações).
    nome: semDinheiroEstreito(d.nome), enderecoPonto: semDinheiroEstreito(d.enderecoPonto), titularConta: semDinheiroEstreito(d.titularConta), materiais: semDinheiro(d.materiais),
    especificacoes: d.especificacoes.map((e) => ({ ...e, valor: semDinheiro(e.valor) })),
  };
}

export { nomeComparavel };

/**
 * "Trocar titularidade?": a conta de luz está no nome de outra pessoa. A decisão do cadastro da venda solar (`outra_pessoa` no
 * titular da homologação) vale primeiro; sem ela, compara o titular da conta com o cliente (nomes normalizados). Sem titular
 * da conta e sem decisão, não há como saber (null).
 */
export function trocarTitularidade(nome: string, titularConta: string, decisaoSolar = ''): boolean | null {
  if (decisaoSolar === 'outra_pessoa') return true;
  if (!nomeComparavel(titularConta)) return decisaoSolar === 'contratante' ? false : null;
  if (!nomeComparavel(nome)) return null;
  return nomeComparavel(titularConta) !== nomeComparavel(nome);
}

export const rotuloFornecimento = (k: string): string => ROTULO_FORNECIMENTO[k] ?? '';
export const simNao = (v: boolean | null): string => (v === null ? '' : v ? 'Sim' : 'Não');

/** Percentual guardado ("33.33") como o relatório mostra ("33,33%"). */
const textoPct = (p: string): string => (p ? `${p.replace('.', ',')}%` : '');

export interface CorpoRelatorio { secoes: SecaoRel[]; camposPendentes: string[] }

export function corpoHomologacao(d: DadosHomologacao): CorpoRelatorio {
  const pendentes: string[] = [];
  const coord = d.coordenadas ? lerCoordenadas(d.coordenadas) : null;
  if (!coord) pendentes.push('Coordenadas (latitude e longitude)');
  else if (!coord.ok) pendentes.push('Coordenadas inválidas (latitude de -90 a 90, longitude de -180 a 180)');
  if (!d.disjuntorTipo) pendentes.push('Tipo de disjuntor');
  if (!d.disjuntorA) pendentes.push('Valor do disjuntor (A)');
  if (d.rateio && d.rateio.beneficiarias.length) {
    if (!d.rateio.modalidade) pendentes.push('Modalidade do rateio');
    for (const b of d.rateio.beneficiarias) {
      if (!b.uc) pendentes.push(`Unidade consumidora da beneficiária ${b.n}`);
      if (!b.titular) pendentes.push(`Titular da beneficiária ${b.n}`);
      if (!b.pct) pendentes.push(`Percentual da beneficiária ${b.n}`);
    }
  }

  const s3: CampoRel[] = [
    { rotulo: 'Endereço do ponto', valor: d.enderecoPonto },
    { rotulo: 'Unidade consumidora', valor: d.unidade },
    { rotulo: 'Titular da conta', valor: d.titularConta },
    { rotulo: 'Trocar titularidade?', valor: simNao(d.trocarTitularidade) },
    { rotulo: 'Tipo de disjuntor', valor: d.disjuntorTipo },
    { rotulo: 'Valor do disjuntor (A)', valor: d.disjuntorA },
    { rotulo: 'Latitude do projeto', valor: coord && coord.ok ? String(coord.lat) : '' },
    { rotulo: 'Longitude do projeto', valor: coord && coord.ok ? String(coord.lon) : '' },
    { rotulo: 'Rede trifásica', valor: d.trifasico },
  ];
  if (d.rateio && d.rateio.beneficiarias.length) {
    s3.push({ rotulo: 'Documento de rateio: modalidade', valor: ROTULO_MODALIDADE[d.rateio.modalidade] ?? '' });
    s3.push({ rotulo: 'Documento de rateio: percentual da geradora', valor: textoPct(d.rateio.geradoraPct) });
    for (const b of d.rateio.beneficiarias) {
      s3.push({ rotulo: `Beneficiária ${b.n}: unidade consumidora`, valor: b.uc });
      s3.push({ rotulo: `Beneficiária ${b.n}: titular`, valor: b.titular });
      if (b.documento) s3.push({ rotulo: `Beneficiária ${b.n}: CPF ou CNPJ`, valor: b.documento });
      if (b.endereco) s3.push({ rotulo: `Beneficiária ${b.n}: endereço`, valor: b.endereco });
      s3.push({ rotulo: `Beneficiária ${b.n}: percentual`, valor: textoPct(b.pct) });
    }
  }

  const secoes: SecaoRel[] = [
    { numero: 1, titulo: TITULOS_SECAO[1], campos: [
      { rotulo: 'Estado', valor: d.uf },
      { rotulo: 'Nome da concessionária', valor: d.concessionaria },
    ] },
    { numero: 2, titulo: TITULOS_SECAO[2], campos: [
      { rotulo: 'Pessoa física ou jurídica', valor: d.tipo === 'PF' ? 'Pessoa física' : d.tipo === 'PJ' ? 'Pessoa jurídica' : '' },
      { rotulo: d.tipo === 'PJ' ? 'CNPJ' : d.tipo === 'PF' ? 'CPF' : 'CPF ou CNPJ', valor: d.documento },
      { rotulo: 'Nome completo', valor: d.nome },
    ] },
    { numero: 3, titulo: TITULOS_SECAO[3], campos: s3 },
    { numero: 4, titulo: TITULOS_SECAO[4], campos: [d.potencia, ...d.especificacoes, { rotulo: 'Materiais', valor: d.materiais }] },
    { numero: 5, titulo: TITULOS_SECAO[5], campos: [] },
  ];
  return { secoes, camposPendentes: pendentes };
}

// ── Dados de cada linha ──────────────────────────────────────────────────────

const txtCad = (v: Valor | undefined): string => (v === null || v === undefined ? '' : String(v).trim());

/** O Estado do ponto: o `uf_ponto`; sem ele, a UF do endereço do cliente; sem ela, a da Cemig (MG). */
export function ufDoPonto(ufPonto: string, ufCliente: string, concessionaria: string): string {
  const a = ufPonto.trim().toUpperCase();
  if (a) return a;
  const b = ufCliente.trim().toUpperCase();
  if (b) return b;
  return nomeComparavel(concessionaria) === 'cemig' ? 'MG' : '';
}

/** PF/PJ pelo `tipo` do cadastro; sem ele, pelo tamanho do CPF/CNPJ. */
export function tipoDaPessoa(tipo: string, documento: string): 'PF' | 'PJ' | '' {
  if (tipo === 'PF' || tipo === 'PJ') return tipo;
  const n = documento.replace(/\D/g, '').length;
  return n === 14 ? 'PJ' : n === 11 ? 'PF' : '';
}

/** Eletroposto: a ficha (já com o cadastro por cima) e o `tipo` guardado no cadastro (para o PF/PJ). */
export function dadosEletroposto(card: CardVendido, reg: RegistroGestao, tipoCadastro: string): DadosHomologacao {
  const colunas = colunasFichaPara(true);
  const v = (k: string): string => {
    const c = celulaFicha(k, card, reg, null);
    const col = colunas.find((x) => x.chave === k);
    return c && col ? textoDoValor(col, c.valor) : '';
  };
  const documento = v('cpf_cnpj');
  const nome = v('cliente');
  const titular = v('titular_conta');
  const conc = v('concessionaria');
  return limparTextos({
    uf: ufDoPonto(v('uf_ponto'), v('uf'), conc),
    concessionaria: conc,
    tipo: tipoDaPessoa(tipoCadastro, documento),
    documento,
    nome,
    enderecoPonto: v('endereco_ponto'),
    unidade: v('unidade_consumidora'),
    titularConta: titular,
    trocarTitularidade: trocarTitularidade(nome, titular),
    disjuntorTipo: v('disjuntor_tipo'),
    disjuntorA: v('disjuntor_a'),
    coordenadas: v('coordenadas'),
    trifasico: v('trifasico'),
    rateio: null,
    potencia: { rotulo: 'Potência total (kW)', valor: v('potencia_kw') },
    especificacoes: [
      { rotulo: 'Equipamento', valor: v('equipamento') },
      { rotulo: 'Quantidade de carregadores', valor: v('qtd_carregadores') },
      { rotulo: 'Quantidade de plugs', valor: v('qtd_plugs') },
    ],
    materiais: v('materiais'),
  });
}

/** O que a venda da planilha (ligada ao card, ou a própria venda solar) diz do equipamento. */
export interface EquipamentoSolar {
  cliente: string; homologacao: string; uf: string; concessionaria: string;
  qtdPlaca: number | null; modeloPlaca: string; potPlaca: number | null;
  qtdInversor: number | null; modeloInversor: string; estrutura: string;
}

export function equipamentoDaPlanilha(
  cols: ColunaInterna[], celulasBrutas: string[], reg: RegistroGestao, derivados?: Record<string, string>, regCard?: RegistroGestao,
): EquipamentoSolar {
  const v = (k: string): Valor => {
    const c = cols.find((x) => x.chave === k);
    return c ? celulaDe(c, celulasBrutas[c.indice] ?? '', reg, derivados?.[k], regCard).valor : null;
  };
  const num = (k: string): number | null => { const x = v(k); return typeof x === 'number' && Number.isFinite(x) ? x : null; };
  return {
    cliente: txtCad(v('cliente')), homologacao: txtCad(v('homologacao')), uf: txtCad(v('uf')), concessionaria: txtCad(v('concessionaria')),
    qtdPlaca: num('qtd_placa'), modeloPlaca: txtCad(v('modelo_placa')), potPlaca: num('pot_placa'),
    qtdInversor: num('qtd_inversor'), modeloInversor: txtCad(v('modelo_inversor')), estrutura: txtCad(v('tipo_estrutura')),
  };
}

const num2 = (n: number): string => String(Math.round(n * 100) / 100).replace('.', ',');

function especificacoesSolar(e: EquipamentoSolar | null): Pick<DadosHomologacao, 'potencia' | 'especificacoes'> {
  const kwp = e && e.qtdPlaca && e.potPlaca ? (e.qtdPlaca * e.potPlaca) / 1000 : null;
  const qtdDe = (n: number | null, modelo: string, unidade: string): string =>
    (n && modelo ? `${n} × ${modelo}` : n ? `${n} ${unidade}` : modelo);
  const modeloPlaca = e ? [e.modeloPlaca, e.potPlaca && !/\d\s*w/i.test(e.modeloPlaca) ? `${num2(e.potPlaca)} W` : ''].filter(Boolean).join(' ') : '';
  const placas = e ? qtdDe(e.qtdPlaca, modeloPlaca, 'módulos') : '';
  const inversor = e ? qtdDe(e.qtdInversor, e.modeloInversor, 'inversores') : '';
  return {
    potencia: { rotulo: 'Potência total (kWp)', valor: kwp === null ? '' : num2(kwp) },
    especificacoes: [
      { rotulo: 'Módulos (placas)', valor: placas },
      { rotulo: 'Inversor', valor: inversor },
      { rotulo: 'Estrutura', valor: e ? e.estrutura : '' },
    ],
  };
}

/** O que o relatório lê do cadastro da venda (só `campos`, sem trilha). */
export interface CadastroLeitura { campos: Partial<Record<string, { valor: string } | undefined>> }

/** Venda solar pelo card: o cadastro do card manda; a venda da planilha ligada só completa (equipamento e, na falta, a concessionária). */
export function dadosVendaSolar(cad: CadastroLeitura | null, planilha: EquipamentoSolar | null, nomeCard: string): DadosHomologacao {
  const c = (k: string): string => cad?.campos[k]?.valor?.trim() ?? '';
  const conc = c('concessionaria') || (planilha ? planilha.concessionaria : '');
  const decisao = c('homologacao_mesmo');
  // O "cliente" do relatório é quem fica com a homologação: o titular da homologação (tuc_*) quando é outra pessoa; senão o contratante.
  const outra = decisao === 'outra_pessoa';
  const documento = outra ? c('tuc_cpf_cnpj') : c('cpf_cnpj');
  const nome = outra ? c('tuc_nome') : (c('nome') || nomeCard);
  const titular = c('titular_conta');
  const forn = c('uc_fornecimento');
  const beneficiarias: BeneficiariaRel[] = [];
  for (let n = 1; n <= 5; n++) {
    const b = { n, uc: c(`benef_${n}_uc`), titular: c(`benef_${n}_titular`), documento: c(`benef_${n}_doc`), endereco: c(`benef_${n}_endereco`), pct: c(`benef_${n}_pct`) };
    if (b.uc || b.titular || b.documento || b.endereco || b.pct) beneficiarias.push(b);
  }
  return limparTextos({
    uf: ufDoPonto(c('uf_ponto'), c('uf'), conc),
    concessionaria: conc,
    tipo: tipoDaPessoa(outra ? '' : c('tipo'), documento),
    documento,
    nome,
    enderecoPonto: c('endereco_ponto'),
    unidade: c('unidade_consumidora'),
    titularConta: titular,
    // Troca quando o titular ATUAL da conta de luz não é quem fica com a homologação.
    trocarTitularidade: trocarTitularidade(nome, titular),
    homologacaoOutra: outra,
    disjuntorTipo: rotuloFornecimento(forn),
    disjuntorA: c('disjuntor_a'),
    coordenadas: c('coordenadas'),
    trifasico: forn ? (forn === 'trifasico' ? 'Sim' : 'Não') : '',
    rateio: beneficiarias.length ? { modalidade: c('rateio_modalidade'), geradoraPct: c('geradora_pct'), beneficiarias } : null,
    ...especificacoesSolar(planilha),
    materiais: c('materiais'),
  });
}

/** Venda solar da planilha mãe (`solar`): não há cadastro nem campos de disjuntor ou coordenadas; o nome é o da homologação. */
export function dadosSolarPlanilha(e: EquipamentoSolar): DadosHomologacao {
  return {
    uf: ufDoPonto('', e.uf, e.concessionaria), concessionaria: e.concessionaria, tipo: '', documento: '', nome: e.homologacao || e.cliente,
    enderecoPonto: '', unidade: '', titularConta: '', trocarTitularidade: null, disjuntorTipo: '', disjuntorA: '', coordenadas: '',
    trifasico: '', rateio: null, ...especificacoesSolar(e), materiais: '',
  };
}

// ── Documentos por seção ─────────────────────────────────────────────────────

export interface DocBruto { slot: string; rotulo: string; mime: string; url: string }
/** `secao` (2, 3 ou 5) e `tipo` (slug do nome do arquivo no ZIP) vêm do servidor: a tela não tem mapa próprio. */
export interface DocRel extends DocBruto { secao: number; tipo: string; arquivo: string }

interface Destino { secao: number; tipo: string }
const COMPLEMENTOS: Record<string, Destino> = {
  documento_imovel: { secao: 5, tipo: 'documento-do-imovel' },
  padrao: { secao: 5, tipo: 'padrao-de-entrada' },
  outros: { secao: 5, tipo: 'outros' },
};
/** Só entra o que serve à engenharia. Contrato, procuração, anuência, ART, projeto, parecer, vistoria e documento de terceiro ficam de fora. */
const DESTINO_DOC: Record<Linha, Record<string, Destino>> = {
  solar: {
    documento: { secao: 2, tipo: 'documento-com-foto' },
    conta_luz: { secao: 3, tipo: 'conta-de-energia' },
    fachada: { secao: 5, tipo: 'fachada' },
    padrao: { secao: 5, tipo: 'padrao-de-entrada' },
    disjuntor: { secao: 5, tipo: 'disjuntor' },
    medidor: { secao: 5, tipo: 'medidor' },
    outros: { secao: 5, tipo: 'outros' },
  },
  eletroposto: {
    documento_titular: { secao: 2, tipo: 'documento-com-foto' },
    conta_luz: { secao: 3, tipo: 'conta-de-energia' },
    conta_luz_geradora: { secao: 5, tipo: 'conta-de-energia-geradora' },
    conta_luz_beneficiaria: { secao: 5, tipo: 'conta-de-energia-beneficiaria' },
    foto_local: { secao: 5, tipo: 'foto-do-local' },
    quadro_eletrico: { secao: 5, tipo: 'quadro-eletrico' },
    instalacao: { secao: 5, tipo: 'instalacao' },
    ...COMPLEMENTOS,
  },
  vendasolar: {
    documento_titular: { secao: 2, tipo: 'documento-com-foto' },
    documento_titular_uc: { secao: 2, tipo: 'documento-com-foto' },
    conta_luz: { secao: 3, tipo: 'conta-de-energia' },
    conta_luz_beneficiaria: { secao: 3, tipo: 'documento-de-rateio' },
    fachada: { secao: 5, tipo: 'fachada' },
    disjuntor: { secao: 5, tipo: 'disjuntor' },
    medidor: { secao: 5, tipo: 'medidor' },
    ...COMPLEMENTOS,
  },
  parceiro: {},   // empresa não tem relatório de engenharia
  integrador: {},
};
/** O documento de quem é o titular ATUAL da conta: só entra quando há troca de titularidade. */
const SLOT_TITULAR_ATUAL: Partial<Record<Linha, string>> = { eletroposto: 'documento_cedente' };

/** O que a IA classificou como documento que NÃO serve à engenharia (mesmo guardado em `outros` ou em outro item). */
export const TIPOS_FORA_DA_HOMOLOGACAO: ReadonlySet<string> = new Set([
  ...SLOTS_FORA_DO_RELATORIO, 'contrato_assinado', 'procuracao', 'anuencia', 'vistoria', 'art', 'projeto', 'parecer_acesso',
]);

const ORDEM_TIPOS = ['documento-com-foto', 'conta-de-energia', 'documento-de-rateio', 'documento-do-titular-atual'];

/** Classifica os documentos por seção do formulário e dá o nome do arquivo no ZIP (`2-documento-com-foto`, `5-padrao-de-entrada-1`). */
export function classificarDocumentos(linha: Linha, docsTodos: DocBruto[], trocaTitularidade: boolean | null, homologacaoOutra = false): DocRel[] {
  const mapa = DESTINO_DOC[linha];
  // Venda solar: o documento com foto é o de quem fica com a homologação. Outra pessoa: o dela; o contratante: o dele, ou o do titular da homologação se só esse veio.
  const temContratante = docsTodos.some((d) => d.slot === 'documento_titular');
  const docs = linha !== 'vendasolar' ? docsTodos : docsTodos.filter((d) => (homologacaoOutra
    ? d.slot !== 'documento_titular' : d.slot !== 'documento_titular_uc' || !temContratante));
  const atual = SLOT_TITULAR_ATUAL[linha];
  const classificados: Array<DocBruto & Destino> = [];
  for (const d of docs) {
    const dest: Destino | null = d.slot === atual
      ? (trocaTitularidade === true ? { secao: 5, tipo: 'documento-do-titular-atual' } : null)
      : (mapa[d.slot] ?? null);
    if (dest) classificados.push({ ...d, ...dest });
  }
  const ordem = (t: string): number => { const i = ORDEM_TIPOS.indexOf(t); return i < 0 ? ORDEM_TIPOS.length : i; };
  classificados.sort((a, b) => a.secao - b.secao || ordem(a.tipo) - ordem(b.tipo));
  const contagem = new Map<string, number>();
  const total = new Map<string, number>();
  for (const d of classificados) total.set(d.tipo, (total.get(d.tipo) ?? 0) + 1);
  return classificados.map((d) => {
    const n = (contagem.get(d.tipo) ?? 0) + 1;
    contagem.set(d.tipo, n);
    // Seção 5 e o rateio levam sempre o número; a conta de energia e o documento com foto, só quando há mais de um.
    const numerado = d.secao === 5 || d.tipo === 'documento-de-rateio' || (total.get(d.tipo) ?? 0) > 1;
    return { slot: d.slot, rotulo: d.rotulo, mime: d.mime, url: d.url, secao: d.secao, tipo: d.tipo, arquivo: `${d.secao}-${d.tipo}${numerado ? `-${n}` : ''}` };
  });
}

export function montarRelatorio(a: {
  linha: Linha; codigo: string; cliente: string; emitidoEm: string;
  dados: DadosHomologacao; documentos: DocBruto[];
}) {
  const corpo = corpoHomologacao(a.dados);
  const documentos = classificarDocumentos(a.linha, a.documentos, a.dados.trocarTitularidade, !!a.dados.homologacaoOutra);
  const tem = (...tipos: string[]): boolean => documentos.some((d) => tipos.includes(d.tipo));
  const docsPend: string[] = [];
  if (!tem('documento-com-foto')) docsPend.push('Documento com foto do cliente');
  if (!tem('conta-de-energia')) docsPend.push('Conta de energia');
  if (!tem('padrao-de-entrada')) docsPend.push('Foto do padrão de entrada');
  if (!tem('disjuntor', 'quadro-eletrico')) docsPend.push(a.linha === 'eletroposto' ? 'Foto do disjuntor ou do quadro elétrico' : 'Foto do disjuntor');
  const benef = a.dados.rateio ? a.dados.rateio.beneficiarias.length : 0;
  if (benef > 0 && documentos.filter((d) => d.tipo === 'documento-de-rateio').length < benef) docsPend.push('Conta de energia das unidades beneficiárias');
  const pendencias = { campos: corpo.camposPendentes, documentos: docsPend };
  return {
    cabecalho: { linha: a.linha, codigo: a.codigo, cliente: a.cliente, emitido_em: a.emitidoEm },
    secoes: corpo.secoes,
    documentos,
    pendencias,
    preliminar: pendencias.campos.length > 0 || pendencias.documentos.length > 0,
  };
}
