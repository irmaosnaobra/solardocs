import { emBolhas } from './bolhas';

// Suporte a múltiplas instâncias Z-API.
// 'solardoc' = linha B2B da SolarDoc (Carla + Giovanna)
// 'io'       = linha B2C Irmãos na Obra (humanos + Bia de recuperação LimpaPro)
export type ZapiInstance = 'solardoc' | 'io';

interface ZapiCreds {
  id?: string;
  token?: string;
  client?: string;
}

function getCreds(instance: ZapiInstance): ZapiCreds {
  if (instance === 'io') {
    return {
      id: process.env.ZAPI_INSTANCE_ID_IO?.trim(),
      token: process.env.ZAPI_TOKEN_IO?.trim(),
      // Client-Token na Z-API é por CONTA (não por instância) — se IO for da mesma conta, usa o mesmo
      client: (process.env.ZAPI_CLIENT_TOKEN_IO || process.env.ZAPI_CLIENT_TOKEN)?.trim(),
    };
  }
  return {
    id: process.env.ZAPI_INSTANCE_ID?.trim(),
    token: process.env.ZAPI_TOKEN?.trim(),
    client: process.env.ZAPI_CLIENT_TOKEN?.trim(),
  };
}

// ─── Desvio de linha (plano B pra quando a B2B cai) ──────────────────────────
// A linha B2B já parou duas vezes levando junto follow-up da Giovanna, curso de
// R$19 e cobrança de Pix — tudo em silêncio. Com `ZAPI_SOLARDOC_VIA_IO=1` TODO
// envio dela passa a sair pela linha IO (34998165040) sem tocar em serviço
// nenhum; tirar a env var volta ao normal.
//
// O que NÃO muda: o inbound. Os pollers leem `ZAPI_*_IO` direto, então a
// resposta do cliente chega na linha IO — onde nenhum agente atende sozinho
// (a Luma, que tinha early-return pra 'io', saiu do código em 05/10/2026), ou
// seja, cai pra humano.
// Ligar isto SÓ com a B2B fora: o teto anti-ban da linha passa a ser dividido
// (ver `carlaThrottle`/`lineThrottle`) e o cliente recebe de um número que não
// conhece.
export function solardocViaIo(): boolean {
  return (process.env.ZAPI_SOLARDOC_VIA_IO || '').trim() === '1';
}

/** Linha FÍSICA que vai levar o envio — aplica o desvio quando ligado. */
function linhaFisica(instance: ZapiInstance): ZapiInstance {
  return instance === 'solardoc' && solardocViaIo() ? 'io' : instance;
}

/** Etiqueta de log: mostra o desvio quando ele acontece (`solardoc→io`). */
function tagLinha(instance: ZapiInstance, linha: ZapiInstance): string {
  return instance === linha ? instance : `${instance}→${linha}`;
}

export function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// Circuit-breaker por instância, fail-open e auto-expirável. Quando a instância
// Z-API está fora (ex: "Instance not found" = deletada/cancelada/token errado),
// SEM isto cada tick de cron re-tentava 20 cards × 3 chamadas = ~60 falhas/min
// nos logs, floodando observabilidade e queimando execução — visto desde 30/jun.
// Aqui: a 1ª falha marca um cooldown; chamadas seguintes na mesma janela
// short-circuitam sem tocar a rede. Expira sozinho → quando a instância volta,
// o próximo tick tenta de novo (recuperação automática, sem probe de status que
// poderia dar falso-negativo e barrar envio legítimo).
const COOLDOWN_MS = 60_000;
const instanceCooldownUntil: Record<string, number> = {};
// "Instance not found" é PERMANENTE (não adianta retentar na mesma chamada) —
// além de disparar o cooldown, pula os retries internos.
const PERMANENT_ERR = /Instance not found/i;

/** A linha física desta instância falhou há menos de 60s? É o mesmo cooldown
 *  que faz o `zapiPost` pular o envio, exposto pra quem precisa decidir ANTES
 *  de mexer em dado que pressupõe a mensagem saindo. Vale só pra esta
 *  invocação (é memória), então quem pergunta também deve olhar o monitor. */
export function linhaEmCooldown(instance: ZapiInstance = 'solardoc'): boolean {
  const cd = instanceCooldownUntil[linhaFisica(instance)];
  return !!cd && Date.now() < cd;
}

export function fmtPhone(raw: string): string {
  const d = raw.replace(/\D/g, '');
  return d.startsWith('55') ? d : `55${d}`;
}

export async function zapiPost(
  path: string,
  body: unknown,
  retries = 2,
  instance: ZapiInstance = 'solardoc',
): Promise<any> {
  // Linha física: com o desvio ligado, um envio pedido pra 'solardoc' sai pela IO.
  const linha = linhaFisica(instance);
  const tag = tagLinha(instance, linha);
  const { id, token, client } = getCreds(linha);
  if (!id || !token || !client) {
    throw new Error(`[zapi:${tag}] credenciais Z-API ausentes (verifique ZAPI_INSTANCE_ID${linha === 'io' ? '_IO' : ''}, ZAPI_TOKEN${linha === 'io' ? '_IO' : ''}, ZAPI_CLIENT_TOKEN)`);
  }

  // Circuit-breaker: se esta instância falhou há pouco (instância fora), nem
  // toca a rede — evita o flood de 60 falhas/min por tick de cron. Chaveado pela
  // linha FÍSICA: com o desvio ligado, os dois canais compartilham a mesma.
  const cd = instanceCooldownUntil[linha];
  if (cd && Date.now() < cd) {
    throw new Error(`[zapi:${tag}] em cooldown (instância indisponível há <60s) — pulando envio`);
  }

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(
        `https://api.z-api.io/instances/${id}/token/${token}/${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Client-Token': client },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const txt = await res.text().catch(() => '');
        if (!txt) return null;
        try { return JSON.parse(txt); } catch { return txt; }
      }
      const txt = await res.text().catch(() => res.status.toString());
      lastErr = new Error(`[zapi:${tag}] HTTP ${res.status} — ${txt}`);
      // 4xx é a linha (ou o pedido) dizendo NÃO: número inválido, sessão caída,
      // desconectado, limite. Retentar não muda a resposta, só triplica o
      // tráfego exatamente na hora em que a linha estava pedindo silêncio, que é
      // a hora em que ela mais precisa parar. 429 e 408 são a exceção: ali o
      // servidor está pedindo espera, e esperar é a resposta certa.
      //
      // 5xx continua retentando, porque é do lado deles e costuma passar.
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) {
        instanceCooldownUntil[linha] = Date.now() + COOLDOWN_MS;
        throw lastErr;
      }
    } catch (err) {
      if (err instanceof Error && /HTTP 4\d\d/.test(err.message)) throw err;  // já classificado acima
      lastErr = err instanceof Error ? err : new Error(String(err));
    }
    // Erro PERMANENTE (instância não existe): abre o cooldown e para de retentar
    // — retentar "not found" só multiplica o flood. Cobre falha via HTTP (body
    // "Instance not found") E via exceção de rede que contenha a mesma marca.
    if (PERMANENT_ERR.test(lastErr.message)) {
      instanceCooldownUntil[linha] = Date.now() + COOLDOWN_MS;
      throw lastErr;
    }
    if (attempt < retries) await sleep(1000 * (attempt + 1));
  }
  throw lastErr ?? new Error(`[zapi:${tag}] falha desconhecida`);
}

// DELETE /messages?phone=X&messageId=Y&owner=true — usado pra apagar
// um card antigo do grupo antes de mandar versão atualizada.
export async function zapiDelete(
  path: string,
  query: Record<string, string>,
  instance: ZapiInstance = 'solardoc',
): Promise<void> {
  const linha = linhaFisica(instance);
  const { id, token, client } = getCreds(linha);
  if (!id || !token || !client) {
    throw new Error(`[zapi:${tagLinha(instance, linha)}] credenciais Z-API ausentes`);
  }
  const qs = new URLSearchParams(query).toString();
  const res = await fetch(
    `https://api.z-api.io/instances/${id}/token/${token}/${path}?${qs}`,
    { method: 'DELETE', headers: { 'Client-Token': client } },
  );
  if (!res.ok && res.status !== 204) {
    const txt = await res.text().catch(() => res.status.toString());
    throw new Error(`[zapi:${instance}] DELETE ${path} HTTP ${res.status} — ${txt}`);
  }
}

export async function showTyping(phone: string, durationMs = 1500, instance: ZapiInstance = 'solardoc'): Promise<void> {
  await zapiPost('send-typing', { phone: fmtPhone(phone), duration: durationMs }, 2, instance).catch(() => {});
  await sleep(durationMs);
}

// `retries` (padrão 2, o que todo chamador antigo já recebia): 0 = uma tentativa só, sem reenvio em 5xx, timeout, rede, 429 e 408.
export async function sendWhatsApp(phone: string, message: string, instance: ZapiInstance = 'solardoc', retries = 2): Promise<void> {
  await zapiPost('send-text', { phone: fmtPhone(phone), message }, retries, instance);
}

// Envia figurinha (sticker) do WhatsApp. `sticker` é URL pública de imagem
// (a Z-API converte server-side; ideal 512x512 com fundo transparente).
export async function sendSticker(phone: string, stickerUrl: string, instance: ZapiInstance = 'solardoc'): Promise<void> {
  await zapiPost('send-sticker', { phone: fmtPhone(phone), sticker: stickerUrl }, 2, instance);
}

// Envia imagem. `image` = URL pública OU data URI base64 ("data:image/jpeg;base64,...").
// Usado pra ENCAMINHAR o comprovante de Pix do cliente pro WhatsApp do dono.
export async function sendImage(phone: string, image: string, caption = '', instance: ZapiInstance = 'solardoc'): Promise<void> {
  await zapiPost('send-image', { phone: fmtPhone(phone), image, caption }, 2, instance);
}

// Envia documento (PDF). `document` = URL pública OU data URI base64.
// O endpoint da Z-API carrega a extensão no path: send-document/pdf.
// Usado pra ENCAMINHAR ao dono o comprovante de Pix que veio como PDF do banco —
// sem isto o comprovante em PDF chegava pra ele só como texto, sem o arquivo.
export async function sendDocument(
  phone: string, document: string, fileName = 'documento.pdf', caption = '',
  instance: ZapiInstance = 'solardoc',
): Promise<void> {
  await zapiPost('send-document/pdf', { phone: fmtPhone(phone), document, fileName, caption }, 2, instance);
}

// Áudio e vídeo. `audio`/`video` = URL pública OU data URI base64. Usados pra
// ENCAMINHAR ao consultor o que o cliente mandou — o áudio em que ele conta o
// consumo e o vídeo do telhado são o recado mais rico que chega, e até 13/08 o
// consultor recebia só a contagem ("1 áudio"), nunca o arquivo.
export async function sendAudio(phone: string, audio: string, instance: ZapiInstance = 'solardoc'): Promise<void> {
  await zapiPost('send-audio', { phone: fmtPhone(phone), audio }, 2, instance);
}
export async function sendVideo(
  phone: string, video: string, caption = '', instance: ZapiInstance = 'solardoc',
): Promise<void> {
  await zapiPost('send-video', { phone: fmtPhone(phone), video, caption }, 2, instance);
}

/**
 * Status (story) do WhatsApp da linha IO, em vídeo. `video` é link público (até 10 MB, some em 24 h).
 * A resposta é assíncrona: o `zaapId` e o `messageId` voltam, mas o 200 não prova que saiu.
 * ZERO retry e instância 'io' explícita, de propósito: o status é um frio da 5040 e quem decide se
 * ele pode sair é o statusIo.ts. Reenviar um status sozinho vira duas publicações na linha.
 */
export async function sendVideoStatus(video: string, legenda = ''): Promise<{ zaapId?: string; messageId?: string; id?: string } | null> {
  return zapiPost('send-video-status', { video, caption: legenda }, 0, 'io');
}

export async function sendHuman(
  phone: string,
  parts: string[],
  instance: ZapiInstance = 'solardoc',
  opts?: { slow?: boolean; max?: number; maxBolhas?: number },
): Promise<void> {
  // slow=true → simula leitura+digitação ~15s por bolha (B2B Carla, vendedora humana).
  // Default: rápido (até 2.5s) — agentes de suporte/operacional.
  const minMs = opts?.slow ? 8000  : 800;
  const maxMs = opts?.slow ? 15000 : 2500;
  const perChar = opts?.slow ? 80   : 40;
  // [07/08] Gap entre bolhas: 300ms/1200ms → 2–5s. Duas mensagens com 0,3s de intervalo
  // não são "frase por frase", são duas mensagens no mesmo instante — o padrão que o
  // WhatsApp lê como robô. Humano leva alguns segundos entre um envio e outro, e o
  // sorteio evita o intervalo constante.
  const gapMs = () => (opts?.slow ? 2500 : 2000) + Math.floor(Math.random() * 3000);

  // Ninguém escreve parágrafo pra outro humano no WhatsApp. Aqui é o ÚLTIMO
  // ponto antes da linha, e o ÚNICO que fatia — vale mesmo quando a IA ignora o
  // prompt ou quando o chamador passa o texto inteiro como uma parte só. As
  // partes viram um texto só (o || é a mesma fronteira) pra que o teto de bolhas
  // conte a MENSAGEM inteira, não cada parte. `emBolhas` nunca trunca: Pix
  // copia-e-cola e URL saem inteiros.
  const bolhas = emBolhas(parts.join('||'), { max: opts?.max, maxBolhas: opts?.maxBolhas });

  for (let i = 0; i < bolhas.length; i++) {
    const part = bolhas[i]!;
    const typingMs = Math.min(Math.max(part.length * perChar, minMs), maxMs);
    await showTyping(phone, typingMs, instance);
    await sendWhatsApp(phone, part, instance);
    if (i < bolhas.length - 1) await sleep(gapMs());
  }
}

/**
 * Envio FRIO: uma mensagem só, sempre. Pra todo toque que a pessoa NÃO pediu
 * (recuperação, followup, repescagem, semente, convite de grupo).
 *
 * Frase por frase é bom DENTRO de uma conversa viva — quem está respondendo espera
 * ver a digitação e as bolhas chegando ([[ia-msg-frase-por-frase]] segue valendo pro
 * inbound). Num primeiro contato é o contrário: 3 a 5 mensagens seguidas de um número
 * desconhecido é o gesto que faz a pessoa bloquear e denunciar — e denúncia é o que
 * derruba a linha. O teto anti-ban também conta 1 marcador por toque, então cada toque
 * precisa valer 1 mensagem de verdade pra conta bater.
 *
 * `emBolhas` com maxBolhas=1 junta tudo de volta sem NUNCA truncar (a válvula do
 * módulo garante), então nenhum link ou Pix se perde.
 */
export async function sendFrio(
  phone: string,
  parts: string[],
  instance: ZapiInstance = 'io',
  opts?: { transacional?: boolean },
): Promise<boolean> {
  // Devolve true só quando o envio foi feito (o sendHuman terminou sem lançar); false = a trava calou e NADA saiu.
  // Quem grava "ela falou às HH:MM" depende disto (B2.1, 26/10/2026). Quem ignora o retorno segue como antes.
  // ── PAUSA HUMANA ──────────────────────────────────────────────────────────
  // A trava mora DENTRO do sendFrio, e não em cada chamador, porque esta função
  // é lead-only por construção: toque que a pessoa não pediu. Conferido um a um
  // em 23/09/2026 — os 11 pontos de chamada mandam pra telefone de lead, nenhum
  // pra consultor. É o oposto do `sendHuman`/`sendWhatsApp`, que servem os dois
  // lados e por isso são travados no chamador (ver pausaHumana.ts).
  //
  // Toque frio é justamente o pior atropelo: a pessoa está conversando com a
  // Giovanna e recebe um "oi, tudo bem?" de robô no meio.
  if (!opts?.transacional) {
    const { podeFalarComLead, registrarBloqueio } = await import('./whatsapp/pausaHumana');
    const d = await podeFalarComLead(phone);
    if (!d.pode) {
      await registrarBloqueio(phone, 'sendFrio');
      return false;
    }
  }
  await sendHuman(phone, parts, instance, { maxBolhas: 1, max: 900 });
  return true;
}

export async function sendZAPI(phone: string, message: string, instance: ZapiInstance = 'solardoc'): Promise<void> {
  await zapiPost('send-text', { phone: fmtPhone(phone), message }, 2, instance);
}

/**
 * Esse número tem WhatsApp? (GET phone-exists, só consulta: nada é enviado.) 'sim' | 'nao' | 'erro'.
 * Usada pelo robô do quiz do SolarDoc antes da 1ª mensagem. Qualquer erro, resposta estranha, timeout ou credencial
 * ausente vale 'erro' (quem chama NÃO envia). Não mexe no cooldown da instância e nunca escreve o telefone no log.
 */
export async function numeroTemWhatsApp(phone: string, instance: ZapiInstance = 'io'): Promise<'sim' | 'nao' | 'erro'> {
  try {
    const { id, token, client } = getCreds(linhaFisica(instance));
    if (!id || !token || !client) return 'erro';
    const res = await fetch(`https://api.z-api.io/instances/${id}/token/${token}/phone-exists/${fmtPhone(phone)}`, {
      method: 'GET', headers: { 'Client-Token': client }, signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return 'erro';
    const j = await res.json().catch(() => null) as { exists?: unknown } | null;
    if (j && j.exists === true) return 'sim';
    if (j && j.exists === false) return 'nao';
    return 'erro';
  } catch {
    return 'erro';
  }
}

// Envia mensagem pra grupo Z-API. NÃO formata phone (já é ID de grupo no
// formato "120363xxx-group" ou similar). A linha precisa ser membro do grupo.
// Retorna messageId pra permitir delete posterior (usado em cards atualizáveis).
// `retries`: tentativas EXTRAS dentro do zapiPost (padrão 2, o de sempre). Quem não pode arriscar duplicar (o aviso de orçamento) passa 0:
// 5xx seguido de 4xx/429 pareceria "não saiu" quando a 1ª tentativa pode ter entregado.
export async function sendToGroup(groupId: string, message: string, instance: ZapiInstance = 'solardoc', retries = 2): Promise<{ messageId: string | null }> {
  const r = await zapiPost('send-text', { phone: groupId, message }, retries, instance);
  const messageId = r && typeof r === 'object'
    ? (r.messageId || r.zaapId || r.id || null)
    : null;
  return { messageId: messageId ? String(messageId) : null };
}

// Apaga uma mensagem que NÓS enviamos pro grupo (ou pra um contato).
// Usar antes de re-enviar um card atualizado pra evitar bagunça no grupo.
export async function deleteGroupMessage(
  groupId: string,
  messageId: string,
  instance: ZapiInstance = 'solardoc',
): Promise<void> {
  await zapiDelete('messages', {
    phone: groupId,
    messageId,
    owner: 'true',
  }, instance);
}
