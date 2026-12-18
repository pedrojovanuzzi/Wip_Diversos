import { CategoriaCodef, CreditoIbsCbs } from "../entities/CodefPlanoConta";

/**
 * Palpite inicial para cada plano de contas do MKAuth.
 *
 * Foi montado a partir dos 152 planos de contas que existem hoje no
 * `sis_contaspagar`. Não é verdade absoluta: é o que evita começar com a tela
 * inteira em branco. Qualquer linha em `codef_plano_contas` vence o que está
 * aqui, e é assim que uma decisão do contador deve ser registrada — não
 * editando este arquivo.
 *
 * Duas escolhas que valem explicar:
 *
 * - Encargos de folha (FGTS, INSS, previdência, IRRF sobre salário) entram em
 *   `pessoal`, não em tributo. São custo de mão de obra; "Carga Tributária" no
 *   CODEF é o imposto sobre a operação.
 * - Compra de equipamento, veículo e poste é `capex`: vira depreciação e a
 *   planilha manda deixar depreciação de fora do EBITDA.
 *
 * Os planos genéricos de valor alto — `outros` (R$ 1,18 mi acumulado),
 * `IMPOSTO - TED`, `COMPRAS MERCADO LIVRE`, `COMPRA DIVERSAS` — ficam de fora
 * de propósito. São ambíguos demais para um palpite, e cair calado em "Outras
 * Despesas" estragaria o EBITDA sem ninguém perceber. Aparecem na tela como
 * não classificados até alguém decidir.
 */
export const PLANOS_PADRAO: Record<string, CategoriaCodef> = {};

const definir = (categoria: CategoriaCodef, planos: string[]) => {
  for (const plano of planos) PLANOS_PADRAO[normalizarPlano(plano)] = categoria;
};

/**
 * Normaliza para comparar: sem acento, sem espaço sobrando, tudo em maiúscula.
 *
 * Não tenta consertar os nomes com a codificação quebrada que existem na base
 * ("MANUTENíƒâ€¡íƒÆ’O") — a coluna é latin1 e o estrago está gravado. Esses
 * caem como não classificados e são mapeados na tela, uma vez cada.
 */
export function normalizarPlano(valor: string): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

definir("pessoal", [
  "salario",
  "13salario",
  "vale",
  "ferias",
  "fgts",
  "inss",
  "planodesaude",
  "dispensa",
  "CONVENIO FARMACIA",
  "SEGURO COLABORADORES",
  "PREVENTIVA EXAME",
  "EXAMES PREVENTIVA",
  "PREVENTIVA ASO ANUAL",
  "ASO DEMISSIONAL/ADMISSIONAL",
  "ALIMENTACAO",
  "PAES CAFE DA MANHA",
  "MARMITAS",
  "ACADEMIA PROJETO SAUDE",
  "UNIFORMES 2024",
  "UNIFORME KEZO",
  "CURSOS NR35 E NR10",
  "CURSOS ONLINE",
  "CURSO NR1 - IZABEL",
  "CURSO NR10 VIANATEL - ARNALDO MARCHI",
  "PLATAFORMA DE CURSOS",
  "CRT DO TECNICO",
  "CRT DE PROJETOS",
  "CRT PROJETOS",
  "CONTRIBUICAO PREVIDENCIA",
  "CONTRIBUICAO PREVIDENCIA-IRRF",
  "PREVIDENCIA SOCIAL",
  "FUNDO DE GARANTIA",
  "IMPOSTOS DA FOLHA SALARIAL (FGTS)",
  "IRRF - IMPOSTO DE RENDA SOBRE FOLHA SALARAL",
  // Parcela de empréstimo descontada do salário e repassada na guia do FGTS.
  // A folha é lançada pelo líquido, então o consignado completa o custo
  // bruto de pessoal. Fica num plano próprio porque não gera crédito.
  "CONSIGNADO FOLHA",
  "PRO LABORE",
  "UNIFORMES",
  "CURSO NR35 PRESENCIAL",
  "CONFRATERNIZACAO",
  "PADARIA PAO PARA CAFE DA MANHA",
]);

definir("link", [
  "internet",
  "LINK DEDICADO CLIG",
  "LINK DEDICADO ALGAR",
  "LINK DEDICADO BRAYO",
  "DDOS VIVO",
  "DDOC VIVO",
  "NIC BR",
  "ASN - BLOCOS DE IP - TARIFA ANUAL",
  "TV SISTEMA",
  "PLATAFORMA DE TV",
  // Poste e a travessia pela balsa da AES Tietê são infraestrutura da rede (a
  // fibra passa por eles), não locação de imóvel: ficam com link/backbone, e
  // Aluguel guarda só imóvel.
  "COMPARTILHAMENTO DE POSTES CPFL",
  "AES TIETE AREALVA",
]);

definir("manutencao", [
  "manutencao",
  "reparos",
  "MATERIAL DE CONSTRUCAO",
  "COMPRA DE FERROS",
  "FERRAGENS DOBRAS",
  "CONCRETO OBRA WIP RENOVA CONCRETO",
  "BATERIA MOURA",
  "COMPRA BATERIA",
  "SERVICOS DE ELTRICA",
  // Veículos e máquinas de trabalho da empresa: revisão, conserto e óleo ficam
  // todos aqui, para não se dividirem entre Manutenção e Outras.
  "REVISAO STRADA",
  "REVISAO VEICULAR",
  "CONSERTO CARRO",
  "MANUTENCAO RETROESCAVADEIRA",
  "REPARO MAQUINA",
  "COMPRA DE OLEO MAQUINA",
  "COMPRA DE OLEO MAQUINAS",
  "TELA PARA MANUTENCAO",
  "REPARO E MANUTENCAO",
]);

definir("aluguel", ["aluguel"]);

definir("energia", ["eletricidade"]);

definir("marketing", [
  "propaganda",
  "publicidade",
  "BANNERS BAIRROS",
  "PRINT CALENDARIO",
  "LONA TOTEM",
  "ADESIVACAO STRADA 05",
  "COMPRA DE BONES 100 UNIDADES",
  "ENVIO DE SMS AOS CLIENTES",
  "BRINDES DO ANO DE 2022",
  "BRINDES DE FINAL DE ANO",
  "BRINDES 10 ANOS",
  "ADESIVACAO CARRO",
  "BRINDE DE ESCOVA ROTATIVA PARA CAMINHADA ROSA",
]);

definir("outras", [
  "combustivel",
  "software",
  "contabilidade",
  "telefone",
  "celular",
  "limpeza",
  "seguranca",
  "papelaria",
  "armarinho",
  "impressora",
  "tarifas",
  "cobranca",
  "agua",
  "hospedagem",
  "jornais",
  "transporte",
  "estacionamento",
  "multa",
  "mensalidade",
  "pintura",
  "CONSULTA DE CPF",
  "SOLINTEL ASSESSORIA JURIDICA",
  "SOLINTEL ASSESSORIA TV SEAC",
  "ASSESSORIA",
  "ACESSORIA JURIDICA",
  "ALTERACAO CONTRATO SOCIAL",
  "DOCUMENTO CARTORIO BAURU",
  "CERTIFICADO CNPJ",
  "SEGURO DE AUTOMOVEL",
  "SEGURO VEICULO STRADA",
  "SEGURO DOBLO",
  "IPVA",
  "IPVA 2024",
  "LICENCIAMENTO DE CARRO",
  "ABRINT CREDENCIAS",
  "FENINFRA",
  "MENSALIDADE ALVORADA",
  "BALSA PASSAGEM",
  "FRETE DA COMPRA",
  "DOACAO",
  "DOACAO OUTUBRO ROSA",
  "ALIMENTO E LIMPEZA",
  "FACHADA",
  "FERRAGEM PARA PORTAO E OUTROS",
]);

definir("capex", [
  // Engate, GPS e afins instalados nos veículos de trabalho: bem durável que
  // se incorpora ao veículo, então vira depreciação junto com ele.
  "COMPRA DE ACESSORIOS VEICULO STRADA",
  "COMPRA DE ACESSORIOS VEICULO",
  "equipamentos",
  "moveis",
  "COMPRA DE VEICULO STRADA",
  "VEICULO STRADA",
  "INSTALACAO DE POSTES",
  "COMPRA DE POSTE",
  "ATUALIZACAO SISTEMA SOLAR NA EMPRESA",
  "COMPRA DE VEICULO TIGGO",
  "VEICULO",
  "COMPRA DE EUIPAMENTOS DE GRAVACAO",
]);

definir("tributo_das", [
  "IMPOSTOS SIMPLES NACIONAL",
  "GUIA DAS IMPOSTO SOBRE NOTAS",
]);

definir("tributo_outros", [
  "icms",
  "iprj",
  "cofins",
  "iss",
  "DARF",
  "DARF IRRF",
  "DIFAL - DIFERENCA ALIQUOTA ESTADUAL",
  "DARE-SP DIFERENCIAL DE ALIQUOTA",
  "CFT ANUAL DA EMPRESA",
  "TAXA DE REFORMA TRIBUTARIA",
  "TAXA LOCALIZACAO WIP",
  "TAXA LOCALIZACAO",
  "IRRF SOBRE NOTA CONVENIO",
]);

/**
 * Regras por histórico, avaliadas antes do plano de contas.
 *
 * O plano de contas do MKAuth não é confiável para imposto: o DAS de agosto de
 * 2026 (R$ 44.347) está lançado como `icms`, e só o histórico revela que é
 * Simples Nacional. Sem esta regra o valor continuaria sendo tributo — mas
 * cairia no balde errado se um dia a apuração for feita só com o DAS.
 */
export const HISTORICOS_PADRAO: { contem: string; categoria: CategoriaCodef }[] =
  [{ contem: "SIMPLES NACIONAL", categoria: "tributo_das" }];

/**
 * Crédito de CBS/IBS que cada coluna do CODEF gera quando o plano não tem
 * palpite próprio em `CREDITOS_PADRAO` nem decisão gravada.
 *
 * `outras` fica sem palpite: junta software (crédito cheio), IPVA (sem
 * crédito) e seguro de veículo (regime específico) — precisa decidir plano a
 * plano. Aluguel é palpite de imóvel pago a empresa; aluguel pago a pessoa
 * física fora do regime não gera crédito nenhum.
 */
export const CREDITO_POR_CATEGORIA: Record<CategoriaCodef, CreditoIbsCbs | null> =
  {
    pessoal: "sem_credito",
    link: "credito_cheio",
    manutencao: "credito_cheio",
    aluguel: "credito_reduzido_aluguel",
    energia: "credito_cheio",
    marketing: "credito_cheio",
    outras: null,
    tributo_das: "sem_credito",
    tributo_outros: "sem_credito",
    capex: "credito_cheio",
    financeiro: "sem_credito",
    ignorar: null,
  };

/**
 * Palpite de crédito por plano de contas, quando foge do padrão da coluna.
 *
 * Valor `null` aqui é proposital: o plano aparece como "a definir" mesmo que a
 * coluna dele tivesse palpite (ex.: `ALIMENTACAO` pode ser vale ou refeição
 * dentro da empresa, e cada um tem uma regra).
 */
export const CREDITOS_PADRAO: Record<string, CreditoIbsCbs | null> = {};

const definirCredito = (credito: CreditoIbsCbs | null, planos: string[]) => {
  for (const plano of planos) CREDITOS_PADRAO[normalizarPlano(plano)] = credito;
};

// Dentro de Pessoal: alimentação no expediente, exames e cursos exigidos pela
// atividade mantêm o crédito (cursos e exames: confirmar com o contador).
definirCredito("credito_cheio", [
  "PAES CAFE DA MANHA",
  "PADARIA PAO PARA CAFE DA MANHA",
  "MARMITAS",
  "CURSO NR35 PRESENCIAL",
  "PREVENTIVA EXAME",
  "EXAMES PREVENTIVA",
  "PREVENTIVA ASO ANUAL",
  "ASO DEMISSIONAL/ADMISSIONAL",
  "CURSOS NR35 E NR10",
  "CURSO NR1 - IZABEL",
  "CURSO NR10 VIANATEL - ARNALDO MARCHI",
]);

// Dentro de Outras: serviços e bens usados na operação.
definirCredito("credito_cheio", [
  "software",
  "contabilidade",
  "telefone",
  "celular",
  "hospedagem",
  "limpeza",
  "seguranca",
  "papelaria",
  "impressora",
  "agua",
  "pintura",
  "CONSULTA DE CPF",
  "SOLINTEL ASSESSORIA JURIDICA",
  "SOLINTEL ASSESSORIA TV SEAC",
  "ASSESSORIA",
  "ACESSORIA JURIDICA",
  "CERTIFICADO CNPJ",
  "BALSA PASSAGEM",
  "FRETE DA COMPRA",
  "MANUTENCAO RETROESCAVADEIRA",
  "CONSERTO CARRO",
  "REVISAO STRADA",
  "COMPRA DE OLEO MAQUINA",
  "COMPRA DE OLEO MAQUINAS",
  "FACHADA",
  "FERRAGEM PARA PORTAO E OUTROS",
  // Compartilhamento de poste é serviço, não locação de imóvel.
  "COMPARTILHAMENTO DE POSTES CPFL",
]);

definirCredito("credito_regime_especifico", [
  "combustivel",
  "SEGURO DE AUTOMOVEL",
  "SEGURO VEICULO STRADA",
  "SEGURO DOBLO",
  // Só com cláusula obrigatória em convenção coletiva; sem ela, sem crédito.
  "planodesaude",
  // Vale-alimentação: crédito só sobre os tributos da empresa do vale.
  "vale",
]);

definirCredito("sem_credito", [
  "IPVA",
  "IPVA 2024",
  "LICENCIAMENTO DE CARRO",
  "multa",
  "FENINFRA",
  "ABRINT CREDENCIAS",
  "DOACAO",
  "DOACAO OUTUBRO ROSA",
  "BRINDE DE ESCOVA ROTATIVA PARA CAMINHADA ROSA",
  "BRINDES DO ANO DE 2022",
  "BRINDES DE FINAL DE ANO",
  "BRINDES 10 ANOS",
  "CRT DO TECNICO",
  "CRT DE PROJETOS",
  "CRT PROJETOS",
  "CFT ANUAL DA EMPRESA",
  "SEGURO COLABORADORES",
  "CONVENIO FARMACIA",
  "ACADEMIA PROJETO SAUDE",
  // Repasse de empréstimo do funcionário ao banco: não é compra de bem nem
  // de serviço, então não há CBS/IBS para creditar.
  "CONSIGNADO FOLHA",
]);

// Ambíguos: dependem do que foi comprado ou de quem recebe. O NIC.br é
// associação sem fins lucrativos e ainda não se sabe se vai destacar CBS/IBS:
// conferir a primeira fatura de 2027.
definirCredito(null, [
  "ALIMENTACAO",
  "NIC BR",
  "ASN - BLOCOS DE IP - TARIFA ANUAL",
]);
