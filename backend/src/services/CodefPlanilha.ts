import * as XLSX from "xlsx";

import { CreditoIbsCbs } from "../entities/CodefPlanoConta";
import { Apuracao, COLUNAS_CREDITO, LinhaMes } from "./CodefService";

/**
 * Gera o arquivo da Coleta Mensal CODEF no mesmo desenho da planilha de apoio:
 * uma linha por mês, colunas A a Q, e as colunas calculadas como fórmula de
 * verdade (ROL, Total de Despesas, EBITDA e Dívida Líquida).
 *
 * As fórmulas ficam como fórmula de propósito. Quem recebe o arquivo mexe nos
 * números à mão antes de fechar com o contador, e com valor fixo o total
 * deixaria de acompanhar a correção — que é justamente o erro que a planilha
 * manual já cometia.
 */

const CABECALHOS = [
  "Mês",
  "ROB – Receita\nOperacional Bruta",
  "Descontos\nConcedidos",
  "ROL – Receita\nOperacional Líquida",
  "Desp. Pessoal",
  "Desp. Link /\nBackbone",
  "Desp. Manutenção\nde Rede",
  "Desp. Aluguel /\nCondomínio",
  "Desp. Energia",
  "Desp. Marketing /\nComissões",
  "Outras\nDespesas",
  "Total Despesas\nOperacionais",
  "EBITDA",
  "Carga Tributária\nTotal",
  "Total Empréstimos /\nFinanciamentos",
  "Caixa e Aplicações\nFinanceiras",
  "Dívida\nLíquida",
];

/** Primeira linha de dados na planilha (as quatro de cima são cabeçalho). */
const LINHA_INICIAL = 5;

const moeda = "#,##0.00";

const numero = (v: number): XLSX.CellObject => ({
  t: "n",
  v,
  z: moeda,
});

/**
 * Célula de fórmula, sempre com o valor já calculado junto.
 *
 * O `v` não é enfeite: o SheetJS descarta na escrita a célula que só tem `f`,
 * e a coluna sairia em branco. De quebra, o valor fica visível em leitor que
 * não recalcula fórmula.
 */
const formula = (f: string, v: number): XLSX.CellObject => ({
  t: "n",
  v,
  f,
  z: moeda,
});

const texto = (v: string): XLSX.CellObject => ({ t: "s", v });

export function gerarPlanilhaCodef(apuracao: Apuracao): Buffer {
  const wb = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(wb, abaMensal(apuracao), "CODEF Mensal");
  XLSX.utils.book_append_sheet(wb, abaConferencia(apuracao), "Conferência");
  XLSX.utils.book_append_sheet(wb, abaCreditos(apuracao), "Crédito CBS-IBS");
  XLSX.utils.book_append_sheet(wb, abaFornecedores(apuracao), "Fornecedores");
  XLSX.utils.book_append_sheet(wb, abaLancamentos(apuracao), "Lançamentos");

  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

function abaMensal(apuracao: Apuracao): XLSX.WorkSheet {
  const ws: XLSX.WorkSheet = {};
  const escrever = (ref: string, cell: XLSX.CellObject) => {
    ws[ref] = cell;
  };

  escrever(
    "A1",
    texto(`Coleta Mensal CODEF – Dados Econômico-Financeiros (${apuracao.ano})`),
  );
  escrever(
    "A2",
    texto(
      `Apurado do MKAuth por ${
        apuracao.base === "pagamento" ? "data de pagamento" : "data de vencimento"
      }. Carga tributária: ${
        apuracao.tributos === "das" ? "somente DAS" : "todos os tributos"
      }. Empréstimos e caixa são informados à mão.`,
    ),
  );

  CABECALHOS.forEach((titulo, i) =>
    escrever(XLSX.utils.encode_cell({ r: 3, c: i }), texto(titulo)),
  );

  apuracao.meses.forEach((linha, i) => {
    const l = LINHA_INICIAL + i;
    escreverLinha(escrever, l, linha);
  });

  const primeira = LINHA_INICIAL;
  const ultima = LINHA_INICIAL + apuracao.meses.length - 1;
  const linhaTotal = ultima + 2;
  const total = apuracao.total;

  const totaisPorColuna: [string, number][] = [
    ["B", total.rob],
    ["C", total.descontos],
    ["D", total.rol],
    ["E", total.pessoal],
    ["F", total.link],
    ["G", total.manutencao],
    ["H", total.aluguel],
    ["I", total.energia],
    ["J", total.marketing],
    ["K", total.outras],
    ["L", total.totalDespesas],
    ["M", total.ebitda],
    ["N", total.cargaTributaria],
  ];

  escrever(`A${linhaTotal}`, texto("Total do ano"));
  for (const [col, valor] of totaisPorColuna)
    escrever(
      `${col}${linhaTotal}`,
      formula(`SUM(${col}${primeira}:${col}${ultima})`, valor),
    );

  // Dívida e caixa são saldo, não fluxo: somar os doze meses não significaria
  // nada. A planilha original repete o valor de dezembro, e é o que se faz aqui.
  const dezembro = apuracao.meses[apuracao.meses.length - 1];
  const linhaSaldo = linhaTotal + 1;
  escrever(`A${linhaSaldo}`, texto("Saldo em Dezembro"));
  escrever(`O${linhaSaldo}`, formula(`O${ultima}`, dezembro.emprestimos));
  escrever(`P${linhaSaldo}`, formula(`P${ultima}`, dezembro.caixa));
  escrever(`Q${linhaSaldo}`, formula(`Q${ultima}`, dezembro.dividaLiquida));

  ws["!ref"] = `A1:Q${linhaSaldo}`;
  ws["!cols"] = [{ wch: 18 }, ...CABECALHOS.slice(1).map(() => ({ wch: 16 }))];

  return ws;
}

function escreverLinha(
  escrever: (ref: string, cell: XLSX.CellObject) => void,
  l: number,
  linha: LinhaMes,
): void {
  // Mês em aberto vai marcado: a receita do mês inteiro já está lançada e a
  // despesa não, então o EBITDA da linha não significa nada ainda.
  escrever(
    `A${l}`,
    texto(linha.fechado ? linha.nome : `${linha.nome} (em aberto)`),
  );
  escrever(`B${l}`, numero(linha.rob));
  escrever(`C${l}`, numero(linha.descontos));
  escrever(`D${l}`, formula(`B${l}-C${l}`, linha.rol));
  escrever(`E${l}`, numero(linha.pessoal));
  escrever(`F${l}`, numero(linha.link));
  escrever(`G${l}`, numero(linha.manutencao));
  escrever(`H${l}`, numero(linha.aluguel));
  escrever(`I${l}`, numero(linha.energia));
  escrever(`J${l}`, numero(linha.marketing));
  escrever(`K${l}`, numero(linha.outras));
  escrever(`L${l}`, formula(`SUM(E${l}:K${l})`, linha.totalDespesas));
  escrever(`M${l}`, formula(`D${l}-L${l}`, linha.ebitda));
  escrever(`N${l}`, numero(linha.cargaTributaria));
  escrever(`O${l}`, numero(linha.emprestimos));
  escrever(`P${l}`, numero(linha.caixa));
  escrever(`Q${l}`, formula(`O${l}-P${l}`, linha.dividaLiquida));
}

/**
 * Aba de conferência: o que ficou de fora do EBITDA e por quê.
 *
 * Existe para o número não chegar na Anatel sem ninguém ter visto o que foi
 * descartado — principalmente a despesa sem classificação, que some da planilha
 * mensal sem deixar rastro.
 */
function abaConferencia(apuracao: Apuracao): XLSX.WorkSheet {
  const linhas: (string | number)[][] = [
    ["Conferência da apuração"],
    [],
    ["Fora do EBITDA, por mês"],
    [
      "Mês",
      "Investimento (capex)",
      "Despesa financeira",
      "Sem classificação",
      "Tributos (DAS)",
      "Tributos (demais)",
    ],
    ...apuracao.meses.map((m) => [
      m.nome,
      m.capex,
      m.financeiro,
      m.naoClassificado,
      m.tributoDas,
      m.tributoOutros,
    ]),
    [],
    ["Planos de contas do período"],
    [
      "Plano de contas",
      "Fornecedores",
      "Categoria",
      "Origem",
      "Crédito CBS/IBS",
      "Origem do crédito",
      "Valor",
      "Lançamentos",
      "Exemplo de histórico",
    ],
    ...apuracao.planos.map((p) => [
      p.plano,
      p.fornecedores.join(", "),
      p.categoria ?? "não classificado",
      p.origem,
      p.credito ? ROTULO_CREDITO[p.credito] : "a definir",
      p.creditoOrigem,
      p.valor,
      p.lancamentos,
      p.exemplo ?? "",
    ]),
  ];

  const ws = XLSX.utils.aoa_to_sheet(linhas);
  ws["!cols"] = [
    { wch: 42 },
    { wch: 32 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
    { wch: 42 },
  ];
  return ws;
}

const ROTULO_CREDITO: Record<CreditoIbsCbs, string> = {
  credito_cheio: "Crédito cheio",
  credito_reduzido_aluguel: "Crédito reduzido – aluguel de imóvel (−70%)",
  credito_regime_especifico: "Crédito de regime específico",
  sem_credito: "Sem crédito",
};

/**
 * Despesa do ano separada pelo crédito de CBS/IBS que gera — uma coluna por
 * categoria, que é o que a calculadora do Simples híbrido lê.
 *
 * É o valor pago, não o crédito: cada categoria tem alíquota e regra próprias,
 * e quem aplica é a calculadora. Só vale a partir de 2027, com opção pelo
 * híbrido e CBS/IBS destacados na nota do fornecedor.
 */
function abaCreditos(apuracao: Apuracao): XLSX.WorkSheet {
  const campos = [
    ...COLUNAS_CREDITO.map((c) => c.campo),
    "creditoNaoClassificado",
    "creditoFornecedorSimples",
    "creditoFornecedorSemNota",
    "baseCreditoIcms",
  ] as const;

  const valores = (m: LinhaMes) => campos.map((c) => m[c] as number);

  const linhas: (string | number)[][] = [
    [`Despesas por crédito de CBS/IBS (${apuracao.ano})`],
    [
      "Valor pago no período, não o crédito. Só vale a partir de 2027, com opção pelo Simples híbrido e CBS/IBS destacados na nota.",
    ],
    [],
    [
      "Mês",
      ...COLUNAS_CREDITO.map((c) => ROTULO_CREDITO[c.credito]),
      "A definir",
      "Dessas, de fornecedor do Simples",
      "Dessas, sem nota",
      "Base de crédito de ICMS",
    ],
    ...apuracao.meses.map((m) => [m.nome, ...valores(m)]),
    ["Total do ano", ...valores(apuracao.total)],
  ];

  const ws = XLSX.utils.aoa_to_sheet(linhas);
  ws["!cols"] = [{ wch: 16 }, ...campos.map(() => ({ wch: 24 }))];
  return ws;
}

const ROTULO_REGIME: Record<string, string> = {
  regime_normal: "Regime normal",
  simples_hibrido: "Simples híbrido",
  simples: "Simples",
  sem_nota: "Sem nota / pessoa física",
};

/** Fornecedores cadastrados e o que somaram no ano. */
function abaFornecedores(apuracao: Apuracao): XLSX.WorkSheet {
  const simNao = (v: boolean | null) =>
    v === null ? "não avaliado" : v ? "sim" : "não";

  const linhas: (string | number)[][] = [
    [`Fornecedores (${apuracao.ano})`],
    [],
    [
      "Fornecedor",
      "Reconhecido por",
      "Crédito CBS/IBS",
      "Regime do fornecedor",
      "Crédito de ICMS",
      "Valor no ano",
      "Lançamentos",
      "Planos de contas",
      "Observação",
    ],
    ...apuracao.fornecedores.map((f) => [
      f.nome,
      f.contem,
      f.credito ? ROTULO_CREDITO[f.credito] : "depende / a definir",
      f.regime ? ROTULO_REGIME[f.regime] : "não informado",
      simNao(f.creditoIcms),
      f.valor,
      f.lancamentos,
      f.planos.join(", "),
      f.observacao ?? "",
    ]),
  ];

  const ws = XLSX.utils.aoa_to_sheet(linhas);
  ws["!cols"] = [
    { wch: 36 },
    { wch: 24 },
    { wch: 28 },
    { wch: 20 },
    { wch: 14 },
    { wch: 14 },
    { wch: 12 },
    { wch: 36 },
    { wch: 60 },
  ];
  return ws;
}

/**
 * Cada despesa do ano com o fornecedor reconhecido no histórico/plano, a
 * coluna do CODEF e o crédito — dá para filtrar por fornecedor no Excel.
 * Agrupada por mês, plano e histórico (o mesmo agrupamento da apuração).
 */
function abaLancamentos(apuracao: Apuracao): XLSX.WorkSheet {
  const nomeMes = (mes: number) =>
    apuracao.meses.find((m) => m.mes === mes)?.nome ?? String(mes);

  const linhas: (string | number)[][] = [
    [
      "Mês",
      "Fornecedor",
      "Regime do fornecedor",
      "Plano de contas",
      "Histórico",
      "Coluna do CODEF",
      "Crédito CBS/IBS",
      "Origem do crédito",
      "Valor",
      "Lançamentos",
    ],
    ...apuracao.lancamentos.map((l) => [
      nomeMes(l.mes),
      l.fornecedor ?? "não identificado",
      l.regimeFornecedor ? ROTULO_REGIME[l.regimeFornecedor] : "",
      l.plano,
      l.historico ?? "",
      l.categoria ?? "não classificado",
      l.credito ? ROTULO_CREDITO[l.credito] : "a definir",
      l.creditoOrigem,
      l.valor,
      l.lancamentos,
    ]),
  ];

  const ws = XLSX.utils.aoa_to_sheet(linhas);
  // Filtro no cabeçalho: o uso principal é filtrar por fornecedor.
  ws["!autofilter"] = {
    ref: `A1:J${Math.max(linhas.length, 1)}`,
  };
  ws["!cols"] = [
    { wch: 11 },
    { wch: 34 },
    { wch: 20 },
    { wch: 32 },
    { wch: 48 },
    { wch: 16 },
    { wch: 28 },
    { wch: 16 },
    { wch: 14 },
    { wch: 12 },
  ];
  return ws;
}
