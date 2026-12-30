// Vídeo do Bloco 3 da home: "Veja funcionando: da conta de luz à proposta em menos
// de 1 minuto". É a peça de anúncio do dono (30/12/2026), 720×1280, 31,8 s, 4,96 MB.
//
// COMO TROCAR O VÍDEO: muda `src` e `poster` aqui. O quadro é 9:16 no CSS
// (.video em Landing.module.css); vídeo deitado pede mudar lá também.
//
// ONDE O ARQUIVO MORA: Cloudinary (conta já conectada). NÃO colocar o mp4 em
// /public: vídeo em repositório engorda todo deploy. A URL é a crua, sem
// transformação (q_auto etc.), para não gastar crédito de transformação.
// A capa, leve, mora em /public/tela (pasta com cache no vercel.json).
//
// TETO A VIGIAR: o plano do Cloudinary é o Free, 25 créditos/mês, e 1 crédito =
// 1 GB entregue. Com 4,96 MB, são cerca de 200 exibições cheias por crédito.
// Consumo atual: painel do Cloudinary → Usage.
export const VSL = {
  src: 'https://res.cloudinary.com/v755hoio/video/upload/v1798643814/solardoc/solardoc-video-pagina-v2.mp4',
  // Primeiro quadro do vídeo. Sem ele o iPhone abre num retângulo preto.
  poster: '/tela/solardoc-video-poster.webp',
};
