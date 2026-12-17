// Um texto digitado pelo cliente (nome, cidade, endereço) que vai dentro de UMA linha de aviso ao consultor. Sem isto, uma quebra de linha no nome
// forjaria uma linha própria (ex.: "📲 Toque para chamar: <link falso>"). Um ponto só, usado nos 5 avisos curtos de solar (17/12/2026).
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu;

/** Espaço e quebra de linha viram um espaço; sem `*`, `_`, `~`, crase, emoji, link nem wa.me; cortado em `max` caracteres. */
export function linhaSegura(v: unknown, max = 60): string {
  const t = String(v ?? '')
    .replace(EMOJI, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bwa\.me\/\S*/gi, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(t).slice(0, max).join('').trim();
}
