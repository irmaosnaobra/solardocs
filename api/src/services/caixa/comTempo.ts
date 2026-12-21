// Teto de tempo para um trabalho de fundo dentro de um tick que tem outras tarefas (cron).
// NUNCA lança: devolve `estourou` ou `erro` (só a palavra, sem mensagem do driver, que pode
// carregar telefone ou texto). Ao estourar, avisa o trabalho pelo `AbortSignal` para ele parar
// de pedir ao banco e soltar o que segura; o tick segue sem esperar por ele.

export interface ResultadoComTeto<T> {
  estourou: boolean;
  valor?: T;
  erro?: 'interno';
}

export async function comTeto<T>(
  trabalho: (sinal: AbortSignal) => Promise<T>, tetoMs: number,
): Promise<ResultadoComTeto<T>> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const estouro = new Promise<'estourou'>((resolve) => {
    timer = setTimeout(() => { ctrl.abort(); resolve('estourou'); }, tetoMs);
  });
  const feito: Promise<{ valor: T } | { erro: 'interno' }> = Promise.resolve()
    .then(() => trabalho(ctrl.signal))
    .then((valor) => ({ valor }), () => ({ erro: 'interno' as const }));
  try {
    const r = await Promise.race([feito, estouro]);
    if (r === 'estourou') return { estourou: true };
    return { estourou: false, ...r };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
