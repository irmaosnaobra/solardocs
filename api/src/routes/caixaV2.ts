import { Router, Request, Response, NextFunction } from 'express';
import { caixaIpLimiter, caixaPessoaLimiter } from '../middleware/rateLimiter';
import { exigeConsultor } from './geradorDossie';
import { exigeEquipe, instanciaIO } from './geradorCaixa';
import { ErroBanco, chaveValida } from '../services/gerador/caixaWhatsapp';
import { tentarSyncCurta } from '../services/caixa/sync';
import { lerSocios, verTodosAberto, podeVerTodos, ehSocio, podeVerConversa } from '../services/caixa/autorizacaoCaixa';
import {
  lerVisao, lerVertical, lerLimiteLista, lerCursorLista, listarConversas, carregarConversa, contadores,
} from '../services/caixa/visoes';
import { lerHistorico, lerAntes, lerLimiteHistorico } from '../services/caixa/historico';
import { montarFicha } from '../services/caixa/fichaLead';

// ─────────────────────────────────────────────────────────────────────────────
// CAIXA v2 (Fase 1.1): lista por visão, histórico, ficha e contadores. SÓ LEITURA: só GET, nenhuma escrita no banco
// por estas rotas. Mesmas travas das rotas atuais (`exigeConsultor` + `exigeEquipe` + limitadores), resposta sem cache.
//
// Acesso é decidido no SERVIDOR pelo dono lido AO VIVO em `agendamentos`; o `dono_dica` só filtra a lista.
// Negar é 403 com a mesma mensagem para "é de outro", "não existe" e "ainda não sincronizada": nada de dizer se existe.
// Texto de mensagem e telefone nunca vão para log; erro de banco vira 502 genérico, só com o código no console.
// ─────────────────────────────────────────────────────────────────────────────

const ESPERA_SYNC_MS = 1500;
const MSG_NEGADO = 'Você não tem acesso a esta conversa.';

function semCache(_req: Request, res: Response, next: NextFunction): void {
  res.set('Cache-Control', 'no-store');
  next();
}

function falhou(res: Response, err: unknown): void {
  const codigo = err instanceof ErroBanco ? err.codigo : 'interno';
  console.error('[caixa-v2] leitura falhou', codigo);
  res.status(502).json({ ok: false, error: 'Não consegui ler as conversas agora. Tente de novo em instantes.' });
}

const nomeDe = (req: Request): string => String((req as any).consultor?.nome || '').trim().toLowerCase();

/** Sincronização curta antes de listar. Nunca derruba a lista: erro e demora ficam de fora. */
async function sincronizarSemFalhar(): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      tentarSyncCurta(),
      new Promise<void>((ok) => { timer = setTimeout(ok, ESPERA_SYNC_MS); }),
    ]);
  } catch { console.error('[caixa-v2] sync curta falhou'); }
  finally { if (timer) clearTimeout(timer); }
}

/** Carrega a conversa e decide o acesso. Responde 400/403/502 sozinha e devolve null; senão devolve a conversa. */
async function abrirComAcesso(req: Request, res: Response) {
  const inst = instanciaIO();
  if (!inst) { falhou(res, new ErroBanco('sem-instancia')); return null; }
  const chave = String(req.params.chave ?? '').trim();
  if (!chaveValida(chave)) { res.status(400).json({ ok: false, error: 'Conversa inválida.' }); return null; }
  try {
    const c = await carregarConversa(inst, chave);
    const pode = !!c && podeVerConversa({
      usuario: nomeDe(req), donos: c.vivo.donos, socios: lerSocios(), verTodos: verTodosAberto(),
    });
    if (!c || !pode) { res.status(403).json({ ok: false, error: MSG_NEGADO }); return null; }
    return { inst, chave, ...c };
  } catch (err) { falhou(res, err); return null; }
}

export function mountCaixaV2(router: Router): void {
  const base = [semCache, caixaIpLimiter, exigeConsultor, caixaPessoaLimiter, exigeEquipe] as const;

  router.get('/caixa/v2/conversas', ...base, async (req: Request, res: Response) => {
    const inst = instanciaIO();
    if (!inst) return falhou(res, new ErroBanco('sem-instancia'));
    const usuario = nomeDe(req);
    const visao = lerVisao(req.query.visao);
    const vertical = lerVertical(req.query.vertical);
    const cursor = lerCursorLista(req.query.cursor);
    if (!visao || !vertical || cursor === undefined) { res.status(400).json({ ok: false, error: 'Pedido inválido.' }); return; }
    if (visao === 'todos' && !podeVerTodos(usuario, lerSocios(), verTodosAberto())) {
      res.status(403).json({ ok: false, error: 'Esta visão é só para os sócios.' });
      return;
    }
    try {
      await sincronizarSemFalhar();
      const r = await listarConversas({ instancia: inst, usuario, socio: ehSocio(usuario, lerSocios()), visao, vertical, limite: lerLimiteLista(req.query.limite), cursor });
      res.json({ ok: true, itens: r.itens, proximo_cursor: r.proximo_cursor });
    } catch (err) { falhou(res, err); }
  });

  router.get('/caixa/v2/conversa/:chave', ...base, async (req: Request, res: Response) => {
    const antes = lerAntes(req.query.antes);
    if (antes === undefined) { res.status(400).json({ ok: false, error: 'Pedido inválido.' }); return; }
    const a = await abrirComAcesso(req, res);
    if (!a) return;
    try {
      const h = await lerHistorico({ instancia: a.inst, chave: a.chave, antes, limite: lerLimiteHistorico(req.query.limite) });
      res.json({
        ok: true,
        chave: a.chave,
        nome: a.linha.nome ?? '',
        dono: a.vivo.dono,
        ...(ehSocio(nomeDe(req), lerSocios()) && a.vivo.conflito ? { conflito: true, donos: a.vivo.donos } : {}),
        tem_mais: h.tem_mais,
        proximo_antes: h.proximo_antes,
        mensagens: h.mensagens,
      });
    } catch (err) { falhou(res, err); }
  });

  router.get('/caixa/v2/ficha/:chave', ...base, async (req: Request, res: Response) => {
    const a = await abrirComAcesso(req, res);
    if (!a) return;
    try {
      res.json({ ok: true, ficha: await montarFicha(a.linha, a.vivo, ehSocio(nomeDe(req), lerSocios())) });
    } catch (err) { falhou(res, err); }
  });

  router.get('/caixa/v2/contadores', ...base, async (req: Request, res: Response) => {
    const inst = instanciaIO();
    if (!inst) return falhou(res, new ErroBanco('sem-instancia'));
    const usuario = nomeDe(req);
    const socios = lerSocios();
    try {
      const c = await contadores({
        instancia: inst, usuario,
        todos: podeVerTodos(usuario, socios, verTodosAberto()),
        semCard: ehSocio(usuario, socios),
      });
      res.json({ ok: true, aproximado: true, ...c });
    } catch (err) { falhou(res, err); }
  });
}

export default mountCaixaV2;
