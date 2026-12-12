// Id do grupo "VENDAS, VENDAS E VENDAS" da linha IO (5040), onde cai UMA mensagem por orçamento gerado no Gerador.
// Não é segredo. Arquivo PURO de propósito (mesmo padrão de solardoc/grupoVendasId.ts): nenhum import, nada de banco.
// A env ZAPI_ORCAMENTO_GRUPO_ID, se existir, vale por cima. Vazio = não envia (cai no log e no e-mail do dono).
// NUNCA o grupo de agendamento da IO nem o do eletroposto: a varredura recusa os dois.
export const GRUPO_ORCAMENTOS_ID = '120363420421710389-group';
