'use client';

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Sidebar from '@/components/Sidebar/Sidebar';
import TopBar from '@/components/TopBar/TopBar';
import UpgradeModal from '@/components/UpgradeModal/UpgradeModal';
import InstallBanner from '@/components/InstallBanner/InstallBanner';
import PacoteEntrada from '@/components/Pacote/PacoteEntrada';
import NexusConvite from '@/components/NexusTrilhaCartao/NexusTrilhaCartao';
import { atualizarResumoNexus } from '@/hooks/useNexusTrilhaResumo';
import WhatsAppFab from '@/components/WhatsAppFab/WhatsAppFab';
import LinkPagarPix, { pixRecorrenteLigado } from '@/components/LinkPagarPix/LinkPagarPix';
import { DashboardProvider, useDashboard } from '@/contexts/DashboardContext';
import { isAuthenticated, removeToken } from '@/services/auth';
import api from '@/services/api';
import { marcarSaidaProCheckout } from '@/lib/saidaCheckout';
import styles from './dashboard.module.css';

// PREÇO ÚNICO — a mesma oferta do UpgradeModal, aqui em tela cheia (é a tela de
// quem esgotou os 10 docs grátis). Antes eram dois cards comparando PRO × VIP.
const OFERTA = {
  key: 'ilimitado',
  amount: '67',
  chamada: 'Tudo liberado, sem teto mensal',
  features: [
    'Documentos ilimitados — sem teto mensal',
    'Os 8 tipos: Proposta, Contrato Solar, Procuração, Recibo, Vistoria, Prestação de Serviço, Contrato Vendedor e Proposta Bancária',
    'Modelos prontos pro setor solar',
    'Contratos com a logomarca da sua empresa',
    'Histórico completo e permanente',
    'Dashboard com gráficos e analytics de uso',
    'Clientes e terceiros ilimitados',
    'Acesso antecipado a todo novo recurso',
    'Participa das decisões da plataforma',
    'Suporte prioritário direto no WhatsApp',
  ],
};

function BillingSuspendedPage({ email }: { email: string }) {
  const [loading, setLoading] = useState(false);

  async function abrirPortal() {
    setLoading(true);
    try {
      const { data } = await api.post('/payments/billing-portal');
      window.location.href = data.url;
    } catch {
      alert('Falha ao abrir portal de pagamento. Tente novamente em instantes ou entre em contato pelo WhatsApp (34) 99816-5040.');
      setLoading(false);
    }
  }

  function sair() {
    removeToken();
    window.location.href = '/auth?mode=login';
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--color-bg, #0b1120)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '40px 20px',
    }}>
      <div style={{
        maxWidth: 520,
        width: '100%',
        background: 'linear-gradient(145deg, #1a1200 0%, #2d1f00 50%, #1a1200 100%)',
        border: '1.5px solid rgba(251,191,36,0.4)',
        borderRadius: 22,
        padding: '40px 36px',
        textAlign: 'center',
        boxShadow: '0 4px 28px rgba(251,191,36,0.15)',
      }}>
        
        <h1 style={{ fontSize: '1.6rem', fontWeight: 800, color: '#f8fafc', margin: '0 0 12px', lineHeight: 1.3 }}>
          Sua conta está temporariamente suspensa
        </h1>
        <p style={{ color: '#cbd5e1', fontSize: '0.95rem', lineHeight: 1.6, margin: '0 0 8px' }}>
          A cobrança da sua assinatura não foi processada e os 7 dias de tolerância encerraram.
        </p>
        <p style={{ color: '#cbd5e1', fontSize: '0.95rem', lineHeight: 1.6, margin: '0 0 28px' }}>
          A reativação é <strong style={{ color: '#fbbf24' }}>imediata</strong> assim que você atualizar a forma de pagamento. Todo o seu histórico está preservado.
        </p>

        <button
          onClick={abrirPortal}
          disabled={loading}
          style={{
            width: '100%',
            padding: '16px',
            borderRadius: 12,
            background: 'linear-gradient(135deg,#f59e0b,#fbbf24)',
            color: '#0f172a',
            fontWeight: 900,
            fontSize: '1rem',
            border: 'none',
            cursor: loading ? 'not-allowed' : 'pointer',
            opacity: loading ? 0.6 : 1,
            boxShadow: '0 4px 18px rgba(245,158,11,0.45)',
            marginBottom: 12,
          }}
        >
          {loading ? 'Aguarde...' : 'Atualizar forma de pagamento'}
        </button>

        {/* Conta suspensa é, quase sempre, cartão que não passa mais. Mandar essa
            pessoa só pro portal da Stripe é pedir de novo o que já falhou. */}
        <LinkPagarPix
          texto={pixRecorrenteLigado ? 'Sem cartão? Reative pagando por Pix' : 'Sem cartão? Reative por Pix no WhatsApp'}
          style={{
            display: 'block', textAlign: 'center', marginBottom: 12,
            color: '#cbd5e1', fontSize: '0.9rem', fontWeight: 600,
            textDecoration: 'underline', textUnderlineOffset: 3,
          }}
        />

        <button
          onClick={sair}
          style={{
            width: '100%',
            padding: '12px',
            borderRadius: 12,
            background: 'transparent',
            color: '#94a3b8',
            fontWeight: 600,
            fontSize: '0.9rem',
            border: '1px solid #334155',
            cursor: 'pointer',
          }}
        >
          Sair da conta
        </button>

        <p style={{ color: '#64748b', fontSize: '0.78rem', margin: '24px 0 0' }}>
          {email}
        </p>
        <p style={{ color: '#475569', fontSize: '0.75rem', margin: '12px 0 0', lineHeight: 1.6 }}>
          Precisa de ajuda? WhatsApp <strong style={{ color: '#94a3b8' }}>(34) 99816-5040</strong>
        </p>
      </div>
    </div>
  );
}

function UpgradePage({ email, semGratis, parceiroNexus }: { email: string; semGratis: boolean; parceiroNexus: boolean }) {
  const [loading, setLoading] = useState<string | null>(null);
  const { setUser } = useDashboard();

  // Quem acabou de pagar não precisa recarregar: com a parede de limite 0 na tela, relê o /auth/me a cada 10 s
  // (por até 3 min) e quando a aba volta ao foco. Quando o plano muda, a parede sai sozinha.
  useEffect(() => {
    if (!semGratis) return;
    let lendo = false;
    let montado = true;
    const reler = () => {
      if (lendo) return;
      lendo = true;
      api.get('/auth/me', { timeout: 12000 })
        .then(({ data }) => { if (montado) setUser(data.user); })
        .catch(() => {})
        .finally(() => { lendo = false; });
    };
    const aoVoltar = () => { if (document.visibilityState === 'visible') reler(); };
    const intervalo = setInterval(reler, 10_000);
    const fim = setTimeout(() => clearInterval(intervalo), 180_000);
    window.addEventListener('focus', reler);
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      montado = false;
      clearInterval(intervalo);
      clearTimeout(fim);
      window.removeEventListener('focus', reler);
      document.removeEventListener('visibilitychange', aoVoltar);
    };
  }, [semGratis, setUser]);

  async function assinar(planKey: string) {
    setLoading(planKey);
    try {
      const { data } = await api.post('/payments/create-checkout', { plan: planKey });
      if (data.upgraded) {
        alert('Plano atualizado! A diferença foi cobrada no seu cartão. Recarregando...');
        window.location.reload();
        return;
      }
      marcarSaidaProCheckout(data.cancelUrl);
      window.location.href = data.url;
    } catch {
      alert('Erro ao iniciar pagamento. Tente novamente.');
      setLoading(null);
    }
  }

  return (
    <div style={{
      minHeight: '100vh',
      background: 'var(--color-bg, #0b1120)',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '16px',
    }}>
      <div style={{ textAlign: 'center', marginBottom: 16 }}>

        <h1 style={{ fontSize: 'clamp(1.5rem, 5.9vw, 1.9rem)', lineHeight: 1.2, fontWeight: 800, color: 'var(--color-text)', margin: '0 0 8px' }}>
          {semGratis ? 'Conta criada, falta a assinatura' : 'Seus 10 documentos gratuitos acabaram'}
        </h1>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '1rem', lineHeight: 1.4, margin: 0 }}>
          {semGratis
            ? 'O SolarDoc é liberado com a assinatura. Assine pra gerar suas propostas e documentos.'
            : 'Uma assinatura só, tudo incluso — continue gerando documentos profissionais agora'}
        </p>
        {semGratis && (
          <p style={{ color: '#475569', fontSize: '0.88rem', lineHeight: 1.45, marginTop: 6 }}>Acabou de pagar? A confirmação pode levar alguns instantes. Atualize a página.</p>
        )}
        <p style={{ color: '#475569', fontSize: '0.88rem', lineHeight: 1.45, marginTop: 4 }}>{email}</p>
      </div>

      {/* Um card só: a largura acompanha a oferta única (nos 860px do
          comparativo antigo o card sozinho esticava e quebrava o layout). */}
      <div style={{ width: '100%', maxWidth: 460 }}>
        <div style={{
          background: 'linear-gradient(145deg, #1a1200 0%, #2d1f00 45%, #1a1200 100%)',
          border: '1.5px solid rgba(251,191,36,0.45)',
          borderRadius: 22,
          padding: '16px 20px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          position: 'relative',
          boxShadow: '0 4px 28px rgba(251,191,36,0.15)',
        }}>
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 3 }}>
            <span style={{ fontSize: '1.3rem', fontWeight: 600, color: '#e2e8f0' }}>R$</span>
            <span style={{ fontSize: '2.8rem', fontWeight: 900, letterSpacing: -2, color: '#fff', lineHeight: 1 }}>{OFERTA.amount}</span>
            <span style={{ fontSize: '0.9rem', color: '#94a3b8' }}>/mês</span>
          </div>

          <div style={{
            fontSize: '0.88rem', fontWeight: 700, textAlign: 'center', padding: '6px 12px',
            borderRadius: 8,
            color: '#fbbf24',
            background: 'rgba(251,191,36,0.1)',
            border: '1px solid rgba(251,191,36,0.3)',
          }}>{OFERTA.chamada}</div>

          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
            {OFERTA.features.map((f) => (
              <li key={f} style={{ fontSize: '0.88rem', color: '#cbd5e1', paddingLeft: 18, position: 'relative', lineHeight: 1.35 }}>
                <span style={{ position: 'absolute', left: 0, color: '#fbbf24', fontWeight: 700 }}>✓</span>
                {f}
              </li>
            ))}
          </ul>

          <button
            onClick={() => assinar(OFERTA.key)}
            disabled={loading === OFERTA.key}
            style={{
              marginTop: 4,
              padding: '14px',
              borderRadius: 12,
              fontWeight: 900,
              fontSize: '0.97rem',
              cursor: loading === OFERTA.key ? 'not-allowed' : 'pointer',
              opacity: loading === OFERTA.key ? 0.6 : 1,
              width: '100%',
              letterSpacing: '0.3px',
              transition: 'all 0.2s',
              background: 'linear-gradient(135deg,#f59e0b,#fbbf24)',
              color: '#0f172a',
              border: 'none',
              boxShadow: '0 4px 18px rgba(245,158,11,0.45)',
            }}
          >
            {loading === OFERTA.key ? 'Aguarde...' : 'Assinar agora →'}
          </button>

          <p style={{ textAlign: 'center', fontSize: '0.88rem', lineHeight: 1.45, color: '#94a3b8', margin: '4px 0 0' }}>
            Cancele quando quiser · sem fidelidade
          </p>
        </div>
      </div>

      {/* Esta é a tela de quem esgotou o free — o momento exato em que a pessoa
          decide pagar. Quem não tem cartão precisa de um caminho aqui, não de um
          "fale conosco". */}
      <LinkPagarPix
        style={{
          color: 'var(--color-text-muted)', fontSize: '0.92rem', fontWeight: 600, marginTop: 8,
          display: 'flex', alignItems: 'center', minHeight: 44, textAlign: 'center',
          textDecoration: 'underline', textUnderlineOffset: 3,
        }}
      />

      {/* Os dois links de saída têm 13 px de folga em cima e embaixo: área de toque de 44 px. */}
      <p style={{ color: '#475569', fontSize: '0.88rem', textAlign: 'center' }}>
        Já assinou?{' '}
        <a href="/auth?mode=login" onClick={() => removeToken()} style={{ display: 'inline-block', padding: '13px 0', color: 'var(--ink-blue)', textDecoration: 'underline' }}>
          Entre novamente com o e-mail da compra
        </a>
      </p>
      {parceiroNexus && (
        <p style={{ color: '#475569', fontSize: '0.88rem', textAlign: 'center' }}>
          <a href="/parceiro-nexus" style={{ display: 'inline-block', padding: '13px 0', color: 'var(--ink-blue)', textDecoration: 'underline' }}>Voltar ao Parceiro NEXUS</a>
        </p>
      )}
    </div>
  );
}

// Reserva da marca do sessionStorage: vale enquanto a aba não recarrega. Sem ela, com o
// storage bloqueado, todo clique fora de /empresa voltaria para /empresa. Também cobre
// o caso de o push depois de salvar a empresa chegar antes do /company recarregar.
let orientadoNestaAba = false;

function DashboardLayoutContent({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, setUser, showUpgrade, setShowUpgrade } = useDashboard();
  const [hasCompany, setHasCompany] = useState(false);
  const [companyLoaded, setCompanyLoaded] = useState(false);
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [companyNome, setCompanyNome] = useState<string | null>(null);

  // Rede ou servidor fora do ar NÃO é sessão inválida. Antes, qualquer erro no
  // /auth/me mandava pro login SEM apagar o cookie, e o proxy.ts devolve quem tem
  // cookie pro painel: laço de ida e volta enquanto o banco falhasse (visto ao vivo
  // em 14/09/2026). Agora sessão inválida (401) vai pro login pelo interceptor do
  // api.ts, e falha de servidor mostra aviso com "Tentar de novo".
  const [erroCarga, setErroCarga] = useState(false);
  // Aviso visível já na primeira falha: sem ele a pessoa olhava um spinner mudo por
  // dezenas de segundos durante uma instabilidade e recarregava a página.
  const [tentandoDeNovo, setTentandoDeNovo] = useState(false);

  // Saiu do /parceiro-nexus: a pessoa pode ter enviado o Raio-X lá dentro. O resumo da trilha é buscado de novo
  // para a etiqueta do menu e o cartão sumirem sem recarregar a página.
  const saiuDoParceiro = useRef(false);
  const userIdAtual = user?.id;
  useEffect(() => {
    if (pathname === '/parceiro-nexus') { saiuDoParceiro.current = true; return; }
    if (saiuDoParceiro.current) { saiuDoParceiro.current = false; atualizarResumoNexus(userIdAtual); }
  }, [pathname, userIdAtual]);

  // forceHasCompany: admin navega livre mesmo sem CNPJ; não rebaixar hasCompany
  // por causa da resposta da empresa (mas ainda pegamos logo e nome pra UI).
  const fetchCompany = useCallback((forceHasCompany = false) => {
    // Timeout: um gateway pendurado segurava o spinner até o limite da função.
    api.get('/company', { timeout: 12000 }).then(({ data }) => {
      setHasCompany(forceHasCompany || !!data.company?.cnpj);
      setCompanyLogo(data.company?.logo_base64 || null);
      setCompanyNome(data.company?.nome || null);
      setCompanyLoaded(true);
    }).catch((err) => {
      const status = (err as { response?: { status?: number } }).response?.status;
      // Sem resposta ou 5xx: o muro de CNPJ não pode ser decidido com dado que não
      // chegou, senão quem tem CNPJ cai na tela de cadastrar empresa.
      // 429 (limite de requisições) e 408 também são passageiros.
      if (!status || status >= 500 || status === 429 || status === 408) { setErroCarga(true); return; }
      setCompanyLoaded(true);
    });
  }, []);

  // Estado só muda depois de um await: o efeito da montagem chama isto, e setState
  // síncrono dentro de efeito renderiza em cascata. Quem zera o erro é o botão.
  const carregarSessao = useCallback(async () => {
    // Duas tentativas no front: a API já repete a leitura uma vez por dentro.
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        // Timeout: um gateway pendurado segurava o spinner até o limite da função.
        const { data } = await api.get('/auth/me', { timeout: 12000 });
        setUser(data.user);
        // Admin sempre navega livre (não precisa de CNPJ), mas ainda buscamos a
        // empresa pra ter o nome dela na saudação (senão companyNome fica null e
        // a saudação cairia no prefixo do email).
        fetchCompany(!!data.user?.is_admin);
        return;
      } catch (err) {
        const status = (err as { response?: { status?: number } }).response?.status;
        // Só 401 encerra a sessão, e quem faz isso é o interceptor do api.ts. 404 (API
        // antiga durante o deploy), 429 (limite de requisições) e 5xx são passageiros:
        // apagar o cookie aqui deslogava gente com sessão válida.
        if (status === 401) return;
        setTentandoDeNovo(true);
        if (tentativa === 0) await new Promise((ok) => setTimeout(ok, 2000));
      }
    }
    setTentandoDeNovo(false);
    setErroCarga(true);
  }, [fetchCompany, setUser]);

  useEffect(() => {
    if (!isAuthenticated()) {
      router.push('/auth?mode=login');
      return;
    }
    // Fora do corpo síncrono do efeito: carregarSessao mexe em estado, e chamar direto
    // daqui renderiza em cascata. O clearTimeout evita a chamada dupla do StrictMode.
    const inicio = setTimeout(() => { void carregarSessao(); }, 0);

    const handler = () => fetchCompany();
    window.addEventListener('company-saved', handler);
    return () => {
      clearTimeout(inicio);
      window.removeEventListener('company-saved', handler);
    };
  }, [router, fetchCompany, carregarSessao]);

  useEffect(() => {
    const handler = () => setShowUpgrade(true);
    window.addEventListener('limit-reached', handler);
    return () => window.removeEventListener('limit-reached', handler);
  }, [setShowUpgrade]);

  // Orientação do cliente que PAGA e entrou sem empresa cadastrada: leva para
  // /empresa UMA vez por sessão do navegador, depois navega livre (não é muro, ao
  // contrário do free abaixo). Fica antes dos retornos antecipados porque é hook.
  // Mesmas exclusões do free: admin, comprador de kit/avulso e as telas de compra.
  const planoUsuario = user?.plano;
  const pagoSemEmpresa = !!user && companyLoaded && !hasCompany
    && !!planoUsuario && planoUsuario !== 'free'
    && !user.is_admin && !user.tem_kit && !user.tem_produto_avulso
    && user.billing_status !== 'suspended'
    && pathname !== '/pix-recorrente' && pathname !== '/produtos' && !pathname.startsWith('/produtos/');
  useEffect(() => {
    if (!pagoSemEmpresa) return;
    const chave = 'sd-orientacao-empresa';
    let jaOrientado = orientadoNestaAba;
    try {
      if (sessionStorage.getItem(chave) === '1') jaOrientado = true;
    } catch { /* sem storage: vale a marca do módulo */ }
    const marcar = () => {
      orientadoNestaAba = true;
      try { sessionStorage.setItem(chave, '1'); } catch { /* sem storage: vale a marca do módulo */ }
    };
    // Já estando em /empresa a pessoa está orientada: marca e não redireciona.
    if (pathname === '/empresa') { marcar(); return; }
    if (jaOrientado) return;
    // Marca ANTES do replace, para nenhuma navegação seguinte voltar para cá.
    marcar();
    router.replace(`/empresa?welcome=1&plan=${encodeURIComponent(planoUsuario ?? '')}`);
  }, [pagoSemEmpresa, pathname, planoUsuario, router]);

  if (erroCarga && (!user || !companyLoaded)) {
    return (
      <div role="alert" style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        minHeight: '100vh',
        padding: '0 24px',
        textAlign: 'center',
        background: 'var(--color-bg)',
      }}>
        <p style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--color-text)' }}>
          O SolarDoc não respondeu agora.
        </p>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--color-text-muted)', maxWidth: 340 }}>
          Sua conta está normal. É uma instabilidade momentânea, tente de novo em instantes.
        </p>
        <button
          type="button"
          onClick={() => {
            setErroCarga(false);
            if (user) fetchCompany(!!user.is_admin);
            else carregarSessao();
          }}
          style={{
            marginTop: 8,
            minHeight: 44,
            padding: '0 24px',
            border: 'none',
            borderRadius: 10,
            background: 'var(--color-primary)',
            color: '#0f172a',
            fontSize: 15,
            fontWeight: 700,
            fontFamily: 'inherit',
            cursor: 'pointer',
          }}
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  if (!user || !companyLoaded) {
    return (
      <div style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        alignItems: 'center',
        justifyContent: 'center',
        height: '100vh',
        padding: '0 24px',
        textAlign: 'center',
        background: 'var(--color-bg)',
      }}>
        <div style={{
          width: 32,
          height: 32,
          border: '2.5px solid var(--color-border)',
          borderTopColor: 'var(--color-primary)',
          borderRadius: '50%',
          animation: 'sd-spin 0.8s linear infinite',
        }} />
        {tentandoDeNovo && (
          <p role="status" style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: 'var(--color-text-muted)', maxWidth: 320 }}>
            O SolarDoc está demorando pra responder. Tentando de novo...
          </p>
        )}
        <style>{`@keyframes sd-spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // Free user: empresa (CNPJ) continua obrigatória pra ativar o gerador.
  // Mas a navegação é LIVRE — free acessa todas as telas/tipos de documento.
  // O limite do plano free é só no volume (10 docs/mês), não nas features.
  const isFree = user.plano === 'free';
  const isAdminUser = !!user.is_admin;
  // Comprador do kit (Kiwify) fica FORA deste muro. Ele pagou por um curso, não
  // pelo gerador: cair numa tela de CNPJ logo depois de criar a senha é o jeito
  // mais rápido de perder alguém que acabou de comprar. Ele navega livre e recebe
  // o convite pra cadastrar a empresa como banner (logo abaixo), não como portão
  // — o CNPJ volta a ser obrigatório na hora de gerar documento, onde faz sentido.
  // Comprador AVULSO em geral (kit, curso ou qualquer ferramenta) fica fora dos
  // portões abaixo. Ele pagou por uma coisa específica; esbarrar no paywall de
  // OUTRO produto minutos depois de pagar é o caminho mais curto pro reembolso.
  // O campo vem do /auth/me (uma fonte só, sem segunda chamada async aqui).
  // `tem_curso` (compra de curso paga) só vale para a parede de limite 0; nas outras contas nada muda.
  const cursoNoLimiteZero = user.limite_documentos === 0 && !!user.tem_curso;
  const compradorKit = !!user.tem_kit || !!user.tem_produto_avulso || cursoNoLimiteZero;
  // A tela de pagamento por Pix fica FORA de todos os portões abaixo (CNPJ,
  // suspensão, free esgotado). Bloquear quem está tentando pagar é o único erro
  // caro aqui — as três telas que seguem levam pra cá.
  const naTelaPix = pathname === '/pix-recorrente';
  // A LOJA e as mini LPs seguem a mesma lógica da tela de Pix: são onde a pessoa
  // COMPRA. Interceptar quem está indo pagar é o único erro caro aqui — e eram
  // justamente os travados (free sem CNPJ, free sem documento, suspenso) que
  // nunca chegavam na página de compra da ferramenta avulsa.
  const naLoja = pathname === '/produtos' || pathname.startsWith('/produtos/');
  // O Parceiro NEXUS (iframe) também fica fora dos portões: antes o link ia direto para /nexus/app, que nunca passou por eles.
  const naParceiroNexus = pathname === '/parceiro-nexus';
  const deixaPassar = naTelaPix || naLoja || naParceiroNexus;
  // O Parceiro NEXUS ocupa a área de conteúdo inteira com o portal em iframe: nenhum aviso entra em cima dele,
  // senão a página ganha uma segunda barra de rolagem.
  if (isFree && !isAdminUser && !compradorKit && !deixaPassar) {
    if (!hasCompany && pathname !== '/empresa') {
      router.replace('/empresa?welcome=1&plan=free');
      return null;
    }
  }

  // Conta suspensa (D7 do dunning sem pagamento) → tela cheia bloqueando tudo
  // exceto atualização de cartão via Stripe billing portal. Stripe Smart Retries
  // continua tentando em paralelo; se o pagamento cair, o webhook reabre.
  if (user.billing_status === 'suspended') {
    // Exceção pra tela de pagar por Pix — e SEM o resto do app em volta. A pessoa
    // suspensa precisa poder pagar; não precisa voltar a navegar no produto.
    if (deixaPassar) return <div style={{ minHeight: '100vh', background: 'var(--color-bg)', padding: '32px 20px' }}>{children}</div>;
    return <BillingSuspendedPage email={user.email} />;
  }

  const docsRestantes = isFree ? Math.max(0, user.limite_documentos - (user.documentos_usados ?? 0)) : null;
  // Quem comprou uma FERRAMENTA avulsa não cai na tela de "acabaram seus
  // documentos": o teto é do gerador, e ele não comprou o gerador.
  //
  // Repare que aqui é `tem_produto_avulso`, NÃO `compradorKit`. O comprador da
  // isca de R$27 continua vendo essa tela quando esgota os documentos — ele é
  // exatamente quem o funil quer converter em assinante, e tirá-lo daí apagaria
  // uma alavanca que já está funcionando hoje.
  //
  // Na conta que nasceu sem documento (limite 0), a compra de curso também passa: ela pagou e nunca teve documento.
  // O parceiro NEXUS sem documento passa só nas duas telas para onde a trilha dele leva.
  const parceiroNaTrilha = user.limite_documentos === 0 && user.origem_aquisicao === 'nexus'
    && (pathname === '/empresa' || pathname === '/clientes');
  const limitReached = isFree && docsRestantes === 0 && !user.tem_produto_avulso && !cursoNoLimiteZero && !parceiroNaTrilha;

  // Créditos esgotados → tela cheia de upgrade (sem sidebar, sem distrações)
  if (limitReached) {
    // Mesma exceção da suspensão: a tela de pagar por Pix abre sozinha.
    if (deixaPassar) return <div style={{ minHeight: '100vh', background: 'var(--color-bg)', padding: '32px 20px' }}>{children}</div>;
    return <UpgradePage email={user.email} semGratis={user.limite_documentos === 0} parceiroNexus={user.origem_aquisicao === 'nexus'} />;
  }

  return (
    <div className={styles.layout}>
      <Sidebar user={user} hasCompany={hasCompany} companyNome={companyNome} onUpgradeClick={() => setShowUpgrade(true)} />
      <main className={styles.main}>
        <TopBar userEmail={user.email} companyLogo={companyLogo} />
        <div className={styles.content}>
          {/* Parceria NEXUS no topo de toda tela logada (é onde o login cai: /empresa e /dashboard), fora
              das telas de admin, de compra e do próprio /parceiro-nexus. Com a trilha ligada é o cartão da
              trilha (some com o Raio-X enviado, "Agora não" vale só nesta sessão); sem ela, o convite
              antigo. Nunca os dois: quem decide é o NexusConvite. */}
          {!pathname.startsWith('/admin') && !naTelaPix && !naLoja && !naParceiroNexus && <NexusConvite userId={user.id} />}
          {/* Comprador do kit sem empresa: convite, não portão. É o que substitui
              o redirect pra /empresa — ele precisa da empresa cadastrada pros
              modelos saírem com a marca dele, mas descobre isso navegando. */}
          {compradorKit && !hasCompany && pathname !== '/empresa' && !naParceiroNexus && (
            <div style={{
              background: 'rgba(247,164,28,0.08)',
              border: '1px solid rgba(247,164,28,0.3)',
              borderRadius: 10,
              padding: '10px 16px',
              marginBottom: 20,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}>
              <span style={{ fontSize: 13, color: '#f59e0b', fontWeight: 600 }}>
                Cadastre sua empresa para os <strong>contratos e procurações do kit</strong> saírem com seu CNPJ e sua logo.
              </span>
              <button
                onClick={() => router.push('/empresa?from=kit')}
                style={{ fontSize: 12, fontWeight: 700, color: '#f59e0b', textDecoration: 'underline', whiteSpace: 'nowrap', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}
              >
                Cadastrar agora →
              </button>
            </div>
          )}
          {isFree && docsRestantes !== null && docsRestantes > 0 && !naParceiroNexus && (
            <div style={{
              background: docsRestantes <= 2 ? 'rgba(239,68,68,0.08)' : 'rgba(245,158,11,0.08)',
              border: `1px solid ${docsRestantes <= 2 ? 'rgba(239,68,68,0.3)' : 'rgba(245,158,11,0.3)'}`,
              borderRadius: 10,
              padding: '10px 16px',
              marginBottom: 20,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}>
              <span style={{ fontSize: 13, color: docsRestantes <= 2 ? '#ef4444' : '#f59e0b', fontWeight: 600 }}>
                {docsRestantes <= 2
                  ? <>Conta grátis — <strong>{docsRestantes} documento{docsRestantes !== 1 ? 's' : ''}</strong> restante{docsRestantes !== 1 ? 's' : ''} de 10.</>
                  : <>Na conta grátis você só gera <strong>propostas</strong>. Assinando, destrava <strong>contratos, procurações e recibos</strong>.</>}
              </span>
              <button
                onClick={() => setShowUpgrade(true)}
                style={{ fontSize: 12, fontWeight: 700, color: docsRestantes <= 2 ? '#ef4444' : '#f59e0b', textDecoration: 'underline', whiteSpace: 'nowrap', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}
              >
                {docsRestantes <= 2 ? 'Ver assinatura →' : 'Quero destravar →'}
              </button>
            </div>
          )}
          {children}
        </div>
      </main>
      {showUpgrade && <UpgradeModal onClose={() => setShowUpgrade(false)} plano={user.plano} limiteDocumentos={user.limite_documentos} />}
      <WhatsAppFab />
      {/* Convite pra instalar o app: aparece no primeiro acesso (?welcome=1) ou na
          3a visita. É dentro do (dashboard) porque só faz sentido pra quem entrou. */}
      <InstallBanner />
      <PacoteEntrada temEmpresa={hasCompany} upgradeAberto={showUpgrade} />
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardProvider>
      <Suspense fallback={null}>
        <DashboardLayoutContent>{children}</DashboardLayoutContent>
      </Suspense>
    </DashboardProvider>
  );
}
