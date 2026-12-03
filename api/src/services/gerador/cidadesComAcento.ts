// ─────────────────────────────────────────────────────────────────────────────
// CIDADES QUE LEVAM ACENTO (03/12/2026): a conta de luz e a CNH trazem a cidade sem acento ("UBERLANDIA"), e quando nenhuma outra fonte
// (proposta, card) a traz acentuada, o título do cartão e a pasta saíam "Uberlandia". O padrão do dono é com acento.
//
// Dicionário curto e conferido: SÓ cidade que de fato leva acento, com a grafia oficial. Cidade sem acento (Curitiba, Uberaba, Sorocaba,
// Campo Grande...) não entra, porque o dicionário só serve para recuperar acento. Nome ambíguo com outro lugar sem acento também fica de
// fora. Na dúvida, não entra. Sem UF: a cidade é comparada só pelo nome. Módulo puro, só para PONTOS DE SAÍDA (nunca para comparar ou casar).
// ─────────────────────────────────────────────────────────────────────────────
import { nomeComparavel } from './nomesComparaveis';

/** A grafia correta de cada cidade, com acento. A chave de busca sai de `nomeComparavel` (sem acento, minúsculo). */
export const CIDADES_COM_ACENTO: readonly string[] = [
  // Capitais e Brasília (só as que levam acento)
  'Belém', 'Brasília', 'Cuiabá', 'Florianópolis', 'Goiânia', 'João Pessoa', 'Macapá', 'Maceió', 'São Luís', 'São Paulo', 'Vitória',
  // Triângulo Mineiro, Alto Paranaíba
  'Uberlândia', 'Patrocínio', 'Araxá', 'Indianópolis', 'Capinópolis', 'Canápolis', 'Iraí de Minas', 'Conceição das Alagoas', 'Gurinhatã',
  'Santa Vitória', 'Ibiá', 'Unaí', 'Carmo do Paranaíba', 'Rio Paranaíba', 'Guimarânia', 'Pedrinópolis', 'Veríssimo', 'Ipiaçu', 'Araporã',
  'Água Comprida', 'São Francisco de Sales',
  // Sul e centro de Goiás, entorno de Brasília
  'Catalão', 'Anápolis', 'Jataí', 'Quirinópolis', 'Itaberaí', 'Jaraguá', 'Goianésia', 'Luziânia', 'Niquelândia', 'Uruaçu', 'Silvânia',
  'Chapadão do Céu', 'Aparecida de Goiânia', 'Águas Lindas de Goiás', 'Valparaíso de Goiás', 'Santo Antônio do Descoberto',
  // DF (regiões administrativas)
  'Ceilândia', 'Brazlândia', 'Águas Claras', 'Paranoá', 'Guará',
  // MG
  'Divinópolis', 'Teófilo Otoni', 'Sabará', 'Muriaé', 'Itajubá', 'Itaúna', 'Ubá', 'Três Corações', 'Três Pontas', 'São João del-Rei',
  'São Sebastião do Paraíso', 'São Lourenço', 'Ribeirão das Neves', 'Santa Rita do Sapucaí', 'Pará de Minas', 'Ibirité', 'Timóteo',
  'João Monlevade', 'Januária', 'Janaúba', 'Bocaiúva', 'Três Marias', 'Brasília de Minas', 'Paraisópolis', 'Jaíba', 'Araçuaí',
  // SP
  'Mauá', 'Jundiaí', 'São Vicente', 'Guarujá', 'Taubaté', 'Taboão da Serra', 'São Carlos', 'Marília', 'Jacareí',
  'Hortolândia', 'Araçatuba', "Santa Bárbara d'Oeste", 'São José do Rio Preto', 'São Caetano do Sul', 'Sertãozinho', 'Tupã',
  'Lençóis Paulista', 'Matão', 'São Joaquim da Barra', 'Orlândia', 'Jaú', 'Olímpia', 'Santa Fé do Sul', 'Penápolis', 'Tietê', 'Guaíra',
  'Paulínia', 'Cosmópolis', 'São João da Boa Vista', 'Poá', 'Cubatão', 'Peruíbe', 'Itanhaém', 'Ribeirão Preto', 'São José dos Campos',
  'Santo André', 'São Bernardo do Campo',
  // PR
  'Maringá', 'São José dos Pinhais', 'Foz do Iguaçu', 'Paranaguá', 'Araucária', 'Almirante Tamandaré', 'Paranavaí', 'Cambé',
  'Telêmaco Borba', 'Rolândia', 'União da Vitória', 'Ibiporã',
  // SC
  'São José', 'Chapecó', 'Itajaí', 'Jaraguá do Sul', 'Balneário Camboriú', 'São Bento do Sul', 'Caçador', 'Camboriú', 'Araranguá',
  'Içara', 'Xanxerê', 'São Francisco do Sul', 'São Miguel do Oeste', 'Joaçaba', 'Balneário Piçarras',
  // RS
  'São Leopoldo', 'Bento Gonçalves', 'Guaíba', 'Santo Ângelo', 'São Gabriel', 'Capão da Canoa', 'São Borja', 'Tramandaí',
  // RJ
  'São Gonçalo', 'Nova Iguaçu', 'Niterói', 'São João de Meriti', 'Petrópolis', 'Magé', 'Itaboraí', 'Macaé',
  'Teresópolis', 'Maricá', 'Itaguaí', 'Nilópolis', 'Seropédica', 'São Pedro da Aldeia', 'Três Rios', 'Valença',
  // ES
  'São Mateus', 'Nova Venécia', 'Barra de São Francisco', 'Marataízes',
  // BA
  'Vitória da Conquista', 'Camaçari', 'Ilhéus', 'Jequié', 'Simões Filho', 'Eunápolis', 'Santo Antônio de Jesus', 'Luís Eduardo Magalhães',
  'Irecê', 'Conceição do Coité', "Dias d'Ávila",
  // PE
  'Jaboatão dos Guararapes', 'Vitória de Santo Antão', 'São Lourenço da Mata', 'Gravatá',
  // CE
  'Quixadá', 'Eusébio', 'Icó',
  // PA
  'Santarém', 'Cametá', 'Tailândia', 'Óbidos', 'Oriximiná',
  // MT
  'Várzea Grande', 'Rondonópolis', 'Cáceres', 'Juína', 'Colíder', 'Água Boa', 'Poconé',
  // MS
  'Três Lagoas', 'Corumbá', 'Ponta Porã', 'Sidrolândia', 'Paranaíba', 'Caarapó', 'Cassilândia',
  // Outras
  'Parnaíba', 'Mossoró', 'Ji-Paraná', 'Araguaína', 'Palmeira dos Índios', 'Paço do Lumiar', 'São José de Ribamar',
];

/** O dicionário indexado por `nomeComparavel` (exportado para o teste de consistência). */
export const CIDADES_POR_CHAVE: ReadonlyMap<string, string> = new Map(CIDADES_COM_ACENTO.map((g) => [nomeComparavel(g), g] as const));

/** A grafia com acento da cidade (`"UBERLANDIA"` -> `"Uberlândia"`), ou `null` se ela não está no dicionário. Só pelo nome, sem UF. */
export function grafiaDaCidade(nome: string): string | null {
  return CIDADES_POR_CHAVE.get(nomeComparavel(nome)) ?? null;
}
