// FAQ da home (texto da chefe-copy, 08/12/2026).
//
// Mora fora do Landing.tsx de propósito: a página (servidor) gera o FAQPage dos
// dados estruturados a partir desta MESMA lista, então pergunta mudada aqui muda
// nos dois lugares. `**trecho**` vira negrito na tela e sai liso no JSON-LD.

export type ItemFaq = { pergunta: string; resposta: string };

export const FAQ: ItemFaq[] = [
  {
    pergunta: 'Já pago uma plataforma. Por que trocaria?',
    resposta:
      'Se você usa a sua principalmente pra gerar proposta, compare as duas na próxima que fizer. Aqui ela sai do celular, com o número escrito em cima, por R$ 67 por mês. Você não precisa cancelar nada pra testar, e tem 7 dias de garantia.',
  },
  {
    pergunta: 'Quanto custa e quando sou cobrado?',
    resposta:
      'R$ 67 por mês, com documentos ilimitados, histórico salvo e os 8 tipos de documento. A cobrança é **na hora**, no cartão ou no Pix, e o acesso já é liberado. Depois disso, renova uma vez por mês, no mesmo dia.',
  },
  {
    pergunta: 'E se eu não gostar, ou quiser cancelar?',
    resposta:
      'Você tem **7 dias de garantia**: chama no WhatsApp dentro desse prazo e devolvemos o valor integral, sem perguntas. Depois disso, cancela quando quiser, sem multa: no cartão, em **Minha conta → Gerenciar assinatura**; no Pix, no app do seu banco. Não é cobrado no mês seguinte.',
  },
  {
    pergunta: 'Os contratos já vêm prontos?',
    resposta:
      'Vêm como modelos pro setor solar, preenchidos com os dados do seu cadastro. Você confere, ajusta o que precisar e assina com o seu cliente, à mão ou na ferramenta de assinatura que já usa.',
  },
  {
    pergunta: 'A procuração serve pra minha concessionária?',
    resposta:
      'Ela sai com UC, concessionária e os poderes já no lugar. Já geramos procurações para clientes de CEMIG, Equatorial, Copel, Energisa, CPFL, Neoenergia e EDP.',
  },
];

/** Texto liso (sem os marcadores de negrito), para os dados estruturados. */
export function semMarcas(t: string): string {
  return t.replace(/\*\*/g, '');
}
