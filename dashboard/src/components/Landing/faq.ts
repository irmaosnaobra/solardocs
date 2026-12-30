// FAQ da home (texto do dono, 30/12/2026, palavra por palavra: não reescrever).
//
// Mora fora do Landing.tsx de propósito: a página (servidor) gera o FAQPage dos
// dados estruturados a partir desta MESMA lista, então pergunta mudada aqui muda
// nos dois lugares.

export type ItemFaq = { pergunta: string; resposta: string };

export const FAQ: ItemFaq[] = [
  {
    pergunta: 'Já pago uma plataforma. Por que trocaria?',
    resposta:
      'Se você usa a sua principalmente pra gerar proposta, compare as duas na próxima que fizer. Aqui ela sai do celular, com o número escrito em cima, por R$ 67/mês. Não precisa cancelar nada pra testar, e tem 7 dias de garantia.',
  },
  {
    pergunta: 'Quanto custa e quando sou cobrado?',
    resposta:
      'R$ 67 por mês, documentos ilimitados. Cobrança na hora, no cartão ou no Pix, acesso liberado em seguida. Renova uma vez por mês, no mesmo dia.',
  },
  {
    pergunta: 'E se eu não gostar, ou quiser cancelar?',
    resposta:
      '7 dias de garantia com reembolso integral pelo WhatsApp, sem perguntas. Depois, cancela quando quiser, sem multa.',
  },
  {
    pergunta: 'Os contratos já vêm prontos?',
    resposta:
      'Vêm como modelos pro setor solar, preenchidos com os dados do seu cadastro. Você confere, ajusta e assina com o cliente.',
  },
  {
    pergunta: 'A procuração serve pra minha concessionária?',
    resposta:
      'Sai com UC, concessionária e poderes no lugar. Já geramos para clientes de CEMIG, Equatorial, Copel, Energisa, CPFL, Neoenergia e EDP.',
  },
];
