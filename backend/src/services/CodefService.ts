import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import {
  CategoriaCodef,
  CodefPlanoConta,
  CreditoIbsCbs,
} from "../entities/CodefPlanoConta";
import { CodefCompetencia } from "../entities/CodefCompetencia";
import { CodefFornecedor } from "../entities/CodefFornecedor";
import {
  CREDITO_POR_CATEGORIA,
  CREDITOS_PADRAO,
  HISTORICOS_PADRAO,
  PLANOS_PADRAO,
  normalizarPlano,
} from "./codefPlanosPadrao";

/**
 * Coleta Mensal CODEF (Anatel) — apuração a partir do MKAuth.
 *
 * A Anatel pede cinco valores por mês: ROB, Descontos Concedidos, EBITDA,
 * Carga Tributária Total e Dívida Líquida. Faturamento e despesas saem do
 * MKAuth, EBITDA e ROL são fórmula, e o resto depende de informação que o
 * MKAuth não guarda:
 *
 * - Dívida e caixa: não existe cadastro de empréstimo, e o `sis_caixa` é o
 *   caixa interno do sistema (acumulado desde 2014), não o saldo bancário.
 *   Vêm de `codef_competencias`, preenchidos na tela.
 * - Descontos concedidos: `sis_lanc.valordesc` está zerado em toda a base — o
 *   desconto é dado no valor do contrato, não lançado na fatura. A apuração usa
 *   o campo quando ele tiver valor e cai no informado à mão enquanto não tiver.
 *
 * Nada aqui escreve no MKAuth.
 */

/** Como o mês de um lançamento é decidido. */
export type BaseCompetencia = "vencimento" | "pagamento";

/** O que entra em "Carga Tributária Total". */
export type BaseTributos = "das" | "todos";

export const MESES = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

/** As sete colunas de despesa operacional da planilha, na ordem dela. */
export const COLUNAS_DESPESA: CategoriaCodef[] = [
  "pessoal",
  "link",
  "manutencao",
  "aluguel",
  "energia",
  "marketing",
  "outras",
];

/**
 * Campo de `LinhaMes` de cada categoria de crédito de CBS/IBS, na ordem em que
 * vão para a planilha.
 */
export const COLUNAS_CREDITO: { credito: CreditoIbsCbs; campo: CampoValor }[] =
  [
    { credito: "credito_cheio", campo: "creditoCheio" },
    { credito: "credito_reduzido_aluguel", campo: "creditoReduzidoAluguel" },
    { credito: "credito_regime_especifico", campo: "creditoRegimeEspecifico" },
    { credito: "sem_credito", campo: "semCredito" },
  ];

export interface LinhaMes {
  mes: number;
  nome: string;
  /** Receita Operacional Bruta: tudo que foi faturado no mês. */
  rob: number;
  descontos: number;
  /** ROB menos descontos. */
  rol: number;
  pessoal: number;
  link: number;
  manutencao: number;
  aluguel: number;
  energia: number;
  marketing: number;
  outras: number;
  totalDespesas: number;
  /** ROL menos despesas operacionais. */
  ebitda: number;
  tributoDas: number;
  tributoOutros: number;
  /** O que vai no campo da Anatel, conforme a base escolhida. */
  cargaTributaria: number;
  emprestimos: number;
  caixa: number;
  /** Empréstimos menos caixa. Pode ser negativa. */
  dividaLiquida: number;
  /** Investimento no mês. Fica fora do EBITDA; mostrado só para conferência. */
  capex: number;
  /** Juros e encargos de dívida. Também fora do EBITDA. */
  financeiro: number;
  /** Despesa sem classificação: não entra em nenhuma coluna. */
  naoClassificado: number;
  /**
   * Despesa do mês separada pelo crédito de CBS/IBS que gera (Simples
   * híbrido, a partir de 2027). É o valor pago, não o crédito: a calculadora
   * aplica a alíquota de cada categoria. Soma tudo menos o que é "ignorar" —
   * inclusive investimento, tributo e juros, que ficam fora do EBITDA.
   */
  creditoCheio: number;
  creditoReduzidoAluguel: number;
  creditoRegimeEspecifico: number;
  semCredito: number;
  /** Despesa com crédito ainda a definir. */
  creditoNaoClassificado: number;
  /**
   * Parte das três categorias com crédito que foi comprada de fornecedor do
   * Simples (sem híbrido): o crédito real é só a CBS de dentro do DAS dele.
   */
  creditoFornecedorSimples: number;
  /** Parte das categorias com crédito comprada sem nota: crédito nenhum. */
  creditoFornecedorSemNota: number;
  /** Compras de fornecedor marcado com crédito de ICMS (fora do Simples). */
  baseCreditoIcms: number;
  /** Se o mês tem dívida/caixa informados. */
  manualPreenchido: boolean;
  /**
   * Se o mês já terminou.
   *
   * Mês em aberto engana: as faturas do MKAuth são geradas com vencimento
   * futuro, então setembro já mostra a receita inteira do mês enquanto quase
   * nenhuma conta a pagar foi lançada — e o EBITDA sai perto de 100%. Quem
   * copiasse esse número para a Anatel mandaria um valor errado.
   */
  fechado: boolean;
  observacao: string | null;
}

export interface PlanoApurado {
  plano: string;
  categoria: CategoriaCodef | null;
  origem: "manual" | "padrao" | "nao_classificado";
  credito: CreditoIbsCbs | null;
  creditoOrigem: "manual" | "fornecedor" | "padrao" | "nao_classificado";
  valor: number;
  lancamentos: number;
  /** Um histórico de exemplo, para dar contexto na hora de classificar. */
  exemplo: string | null;
  /** Fornecedores cadastrados reconhecidos nos lançamentos deste plano. */
  fornecedores: string[];
}

/**
 * Despesa de um mês agrupada por plano, histórico e fornecedor — o detalhe
 * que vai para a aba "Lançamentos" da planilha.
 */
export interface LancamentoApurado {
  mes: number;
  plano: string;
  historico: string | null;
  fornecedor: string | null;
  regimeFornecedor: CodefFornecedor["regime"];
  categoria: CategoriaCodef | null;
  credito: CreditoIbsCbs | null;
  creditoOrigem: PlanoApurado["creditoOrigem"];
  valor: number;
  lancamentos: number;
}

/** Fornecedor cadastrado, com o que ele somou no ano. */
export interface FornecedorApurado {
  id: number;
  nome: string;
  contem: string;
  credito: CreditoIbsCbs | null;
  regime: CodefFornecedor["regime"];
  creditoIcms: boolean | null;
  observacao: string | null;
  valor: number;
  lancamentos: number;
  /** Planos de contas em que ele apareceu, para conferir o reconhecimento. */
  planos: string[];
}

export interface Apuracao {
  ano: number;
  base: BaseCompetencia;
  tributos: BaseTributos;
  meses: LinhaMes[];
  total: LinhaMes;
  planos: PlanoApurado[];
  naoClassificados: PlanoApurado[];
  fornecedores: FornecedorApurado[];
  /** Só preenchido com `detalhar` (planilha); a tela não precisa. */
  lancamentos: LancamentoApurado[];
}

interface LinhaDespesa {
  mes: number;
  plano: string;
  historico: string | null;
  total: number;
  lancamentos: number;
}

/** Campos numéricos de LinhaMes — os únicos que a apuração soma. */
type CampoValor = {
  [K in keyof LinhaMes]: LinhaMes[K] extends number ? K : never;
}[keyof LinhaMes];

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Arredonda em centavos, senão a soma de floats vira 1234.5600000000002. */
const cent = (v: number): number => Math.round(v * 100) / 100;

class CodefService {
  /**
   * Apura os doze meses do ano.
   *
   * `base` decide o mês de cada lançamento: `vencimento` usa a data de
   * vencimento (competência — é o padrão, e é o que a planilha descreve como
   * "faturado no mês"); `pagamento` usa a data de baixa e considera só o que
   * foi pago, útil para bater com o extrato.
   */
  public async apurar(
    ano: number,
    base: BaseCompetencia = "vencimento",
    tributos: BaseTributos = "todos",
    detalhar = false,
  ): Promise<Apuracao> {
    this.exigirBancos();

    const inicio = `${ano}-01-01`;
    const fim = `${ano + 1}-01-01`;

    const [receitas, despesas, regras, competencias, fornecedores] =
      await Promise.all([
        this.buscarReceitas(inicio, fim, base),
        this.buscarDespesas(inicio, fim, base),
        AppDataSource.getRepository(CodefPlanoConta).find(),
        AppDataSource.getRepository(CodefCompetencia).find({ where: { ano } }),
        AppDataSource.getRepository(CodefFornecedor).find({
          order: { id: "ASC" },
        }),
      ]);

    const porFornecedor = new Map<number, FornecedorApurado>(
      fornecedores.map((f) => [
        f.id,
        {
          id: f.id,
          nome: f.nome,
          contem: f.contem,
          credito: f.credito_ibs_cbs,
          regime: f.regime,
          creditoIcms: f.credito_icms === null ? null : Boolean(f.credito_icms),
          observacao: f.observacao,
          valor: 0,
          lancamentos: 0,
          planos: [],
        },
      ]),
    );

    const meses: LinhaMes[] = MESES.map((nome, i) =>
      this.linhaVazia(i + 1, nome),
    );

    const agora = new Date();
    for (const linha of meses)
      // O primeiro dia do mês seguinte já passou, logo este mês acabou.
      linha.fechado = new Date(ano, linha.mes, 1) <= agora;

    for (const r of receitas) {
      const linha = meses[r.mes - 1];
      if (!linha) continue;
      linha.rob = cent(linha.rob + r.rob);
      linha.descontos = cent(linha.descontos + r.descontos);
    }

    // Acumulado por plano de contas, que alimenta a tela de classificação.
    const porPlano = new Map<string, PlanoApurado>();
    const lancamentos: LancamentoApurado[] = [];

    for (const d of despesas) {
      const linha = meses[d.mes - 1];
      if (!linha) continue;

      const { categoria, origem } = this.classificar(
        d.plano,
        d.historico,
        regras,
      );

      const fornecedor = this.fornecedorDe(d.plano, d.historico, fornecedores);

      const { credito, origem: creditoOrigem } = this.classificarCredito(
        d.plano,
        d.historico,
        categoria,
        regras,
        fornecedor,
      );

      if (!categoria) {
        linha.naoClassificado = cent(linha.naoClassificado + d.total);
      } else if (categoria !== "ignorar") {
        const campo = this.campoDa(categoria);
        linha[campo] = cent(linha[campo] + d.total);
      }

      if (categoria !== "ignorar") {
        const campoCredito = this.campoDoCredito(credito);
        linha[campoCredito] = cent(linha[campoCredito] + d.total);

        const temCredito = credito !== null && credito !== "sem_credito";
        if (temCredito && fornecedor?.regime === "simples")
          linha.creditoFornecedorSimples = cent(
            linha.creditoFornecedorSimples + d.total,
          );
        if (temCredito && fornecedor?.regime === "sem_nota")
          linha.creditoFornecedorSemNota = cent(
            linha.creditoFornecedorSemNota + d.total,
          );
        if (fornecedor?.credito_icms)
          linha.baseCreditoIcms = cent(linha.baseCreditoIcms + d.total);
      }

      if (fornecedor) {
        const f = porFornecedor.get(fornecedor.id)!;
        f.valor = cent(f.valor + d.total);
        f.lancamentos += d.lancamentos;
        if (!f.planos.includes(d.plano)) f.planos.push(d.plano);
      }

      const acumulado = porPlano.get(d.plano) ?? {
        plano: d.plano,
        categoria,
        origem,
        credito,
        creditoOrigem,
        valor: 0,
        lancamentos: 0,
        exemplo: d.historico,
        fornecedores: [],
      };
      if (fornecedor && !acumulado.fornecedores.includes(fornecedor.nome))
        acumulado.fornecedores.push(fornecedor.nome);

      if (detalhar)
        lancamentos.push({
          mes: d.mes,
          plano: d.plano,
          historico: d.historico,
          fornecedor: fornecedor?.nome ?? null,
          regimeFornecedor: fornecedor?.regime ?? null,
          categoria,
          credito,
          creditoOrigem,
          valor: cent(d.total),
          lancamentos: d.lancamentos,
        });
      acumulado.valor = cent(acumulado.valor + d.total);
      acumulado.lancamentos += d.lancamentos;
      if (!acumulado.exemplo) acumulado.exemplo = d.historico;
      porPlano.set(d.plano, acumulado);
    }

    for (const c of competencias) {
      const linha = meses[c.mes - 1];
      if (!linha) continue;
      linha.emprestimos = num(c.emprestimos);
      linha.caixa = num(c.caixa);
      linha.observacao = c.observacao;
      linha.manualPreenchido = true;
      // O desconto lançado na fatura manda; o informado à mão só cobre a
      // ausência dele, para não contar o mesmo desconto duas vezes.
      if (linha.descontos === 0) linha.descontos = num(c.descontos);
    }

    for (const linha of meses) this.aplicarFormulas(linha, tributos);

    const planos = Array.from(porPlano.values()).sort(
      (a, b) => b.valor - a.valor,
    );

    return {
      ano,
      base,
      tributos,
      meses,
      total: this.somarAno(meses, tributos),
      planos,
      naoClassificados: planos.filter((p) => p.origem === "nao_classificado"),
      fornecedores: Array.from(porFornecedor.values()).sort(
        (a, b) => b.valor - a.valor,
      ),
      lancamentos: lancamentos.sort(
        (a, b) =>
          a.mes - b.mes ||
          (a.fornecedor ?? "\uffff").localeCompare(b.fornecedor ?? "\uffff") ||
          b.valor - a.valor,
      ),
    };
  }

  /**
   * Grava a classificação de um plano de contas.
   *
   * Uma regra com `historicoContem` convive com a regra geral do mesmo plano:
   * são as duas linhas que separam o DAS lançado como `icms` do ICMS de
   * verdade.
   *
   * Só muda o que vier em `decisao`: gravar o crédito não fixa a coluna do
   * CODEF, e vice-versa. `null` devolve aquele campo ao palpite padrão.
   */
  public async classificarPlano(
    plano: string,
    decisao: {
      categoria?: CategoriaCodef | null;
      credito?: CreditoIbsCbs | null;
    },
    usuario: string,
    historicoContem?: string | null,
  ): Promise<CodefPlanoConta> {
    const repo = AppDataSource.getRepository(CodefPlanoConta);
    const chaveHistorico = historicoContem?.trim() || null;

    const existente = await repo
      .createQueryBuilder("r")
      .where("r.plano_contas = :plano", { plano: plano.trim() })
      .andWhere(
        chaveHistorico === null
          ? "r.historico_contem IS NULL"
          : "r.historico_contem = :hist",
        chaveHistorico === null ? {} : { hist: chaveHistorico },
      )
      .getOne();

    const registro = existente ?? repo.create({ plano_contas: plano.trim() });
    registro.historico_contem = chaveHistorico;
    if (decisao.categoria !== undefined) registro.categoria = decisao.categoria;
    if (decisao.credito !== undefined)
      registro.credito_ibs_cbs = decisao.credito;
    registro.categoria ??= null;
    registro.credito_ibs_cbs ??= null;
    registro.definido_por = usuario || null;

    return repo.save(registro);
  }

  public async removerClassificacao(id: number): Promise<boolean> {
    const resultado = await AppDataSource.getRepository(
      CodefPlanoConta,
    ).delete(id);
    return (resultado.affected ?? 0) > 0;
  }

  /** Cria ou atualiza um fornecedor (sem `id`, cria). */
  public async salvarFornecedor(
    dados: {
      id?: number;
      nome: string;
      contem: string;
      credito: CreditoIbsCbs | null;
      regime: CodefFornecedor["regime"];
      creditoIcms: boolean | null;
      observacao: string | null;
    },
    usuario: string,
  ): Promise<CodefFornecedor | null> {
    const repo = AppDataSource.getRepository(CodefFornecedor);
    const registro = dados.id
      ? await repo.findOne({ where: { id: dados.id } })
      : repo.create();
    if (!registro) return null;

    registro.nome = dados.nome;
    registro.contem = dados.contem;
    registro.credito_ibs_cbs = dados.credito;
    registro.regime = dados.regime;
    registro.credito_icms = dados.creditoIcms;
    registro.observacao = dados.observacao;
    registro.definido_por = usuario || null;

    return repo.save(registro);
  }

  public async removerFornecedor(id: number): Promise<boolean> {
    const resultado = await AppDataSource.getRepository(
      CodefFornecedor,
    ).delete(id);
    return (resultado.affected ?? 0) > 0;
  }

  /** Salva (ou atualiza) dívida, caixa e descontos de um mês. */
  public async salvarCompetencia(
    ano: number,
    mes: number,
    valores: {
      emprestimos?: number;
      caixa?: number;
      descontos?: number;
      observacao?: string | null;
    },
    usuario: string,
  ): Promise<CodefCompetencia> {
    const repo = AppDataSource.getRepository(CodefCompetencia);
    const registro =
      (await repo.findOne({ where: { ano, mes } })) ?? repo.create({ ano, mes });

    if (valores.emprestimos !== undefined)
      registro.emprestimos = String(valores.emprestimos);
    if (valores.caixa !== undefined) registro.caixa = String(valores.caixa);
    if (valores.descontos !== undefined)
      registro.descontos = String(valores.descontos);
    if (valores.observacao !== undefined)
      registro.observacao = valores.observacao;

    registro.informado_por = usuario || null;

    return repo.save(registro);
  }

  /** Regras gravadas, para a tela mostrar o que já foi decidido. */
  public listarRegras(): Promise<CodefPlanoConta[]> {
    return AppDataSource.getRepository(CodefPlanoConta).find({
      order: { plano_contas: "ASC" },
    });
  }

  /**
   * Faturamento por mês.
   *
   * `valor` é varchar no MKAuth e uma linha da base usa vírgula decimal, daí o
   * REPLACE antes do CAST. Título apagado (`deltitulo`) ou cancelado fica de
   * fora: não foi faturado.
   */
  private async buscarReceitas(
    inicio: string,
    fim: string,
    base: BaseCompetencia,
  ): Promise<{ mes: number; rob: number; descontos: number }[]> {
    const coluna = base === "pagamento" ? "datapag" : "datavenc";
    const filtroPago = base === "pagamento" ? "AND status = 'pago'" : "";

    const linhas = await MkauthSource.query(
      `SELECT MONTH(${coluna}) AS mes,
              SUM(CAST(REPLACE(valor, ',', '.') AS DECIMAL(14,2))) AS rob,
              SUM(valordesc) AS descontos
         FROM sis_lanc
        WHERE deltitulo = 0
          AND status <> 'cancelado'
          ${filtroPago}
          AND ${coluna} >= ? AND ${coluna} < ?
        GROUP BY MONTH(${coluna})`,
      [inicio, fim],
    );

    return linhas.map((l: any) => ({
      mes: num(l.mes),
      rob: num(l.rob),
      descontos: num(l.descontos),
    }));
  }

  /**
   * Contas a pagar por mês, plano de contas e histórico.
   *
   * Agrupa pelo histórico também porque é ele que desempata quando o plano de
   * contas está errado. São poucas centenas de linhas por ano.
   */
  private async buscarDespesas(
    inicio: string,
    fim: string,
    base: BaseCompetencia,
  ): Promise<LinhaDespesa[]> {
    const coluna = base === "pagamento" ? "datapg" : "vencimento";
    const filtroPago = base === "pagamento" ? "AND status = 'liquidado'" : "";

    const linhas = await MkauthSource.query(
      `SELECT MONTH(${coluna}) AS mes,
              planodecontas AS plano,
              historico,
              SUM(valor) AS total,
              COUNT(*) AS lancamentos
         FROM sis_contaspagar
        WHERE ${coluna} >= ? AND ${coluna} < ?
          ${filtroPago}
        GROUP BY MONTH(${coluna}), planodecontas, historico`,
      [inicio, fim],
    );

    return linhas.map((l: any) => ({
      mes: num(l.mes),
      plano: String(l.plano ?? "").trim() || "(sem plano de contas)",
      historico: l.historico ? String(l.historico) : null,
      total: num(l.total),
      lancamentos: num(l.lancamentos),
    }));
  }

  /**
   * Decide a categoria de um lançamento.
   *
   * Ordem: regra gravada com histórico, regra gravada do plano, histórico
   * padrão, plano padrão, não classificado. O histórico vem antes do plano
   * porque é o mais específico dos dois.
   */
  private classificar(
    plano: string,
    historico: string | null,
    regras: CodefPlanoConta[],
  ): { categoria: CategoriaCodef | null; origem: PlanoApurado["origem"] } {
    const planoNorm = normalizarPlano(plano);
    const historicoNorm = normalizarPlano(historico ?? "");

    // Linha que só guarda o crédito não decide a coluna do CODEF.
    const doPlano = regras.filter(
      (r) => r.categoria && normalizarPlano(r.plano_contas) === planoNorm,
    );

    const porHistorico = doPlano.find(
      (r) =>
        r.historico_contem &&
        historicoNorm.includes(normalizarPlano(r.historico_contem)),
    );
    if (porHistorico?.categoria)
      return { categoria: porHistorico.categoria, origem: "manual" };

    const geral = doPlano.find((r) => !r.historico_contem);
    if (geral?.categoria) return { categoria: geral.categoria, origem: "manual" };

    const padraoHistorico = HISTORICOS_PADRAO.find((r) =>
      historicoNorm.includes(normalizarPlano(r.contem)),
    );
    if (padraoHistorico)
      return { categoria: padraoHistorico.categoria, origem: "padrao" };

    const padrao = PLANOS_PADRAO[planoNorm];
    if (padrao) return { categoria: padrao, origem: "padrao" };

    return { categoria: null, origem: "nao_classificado" };
  }

  /**
   * Fornecedor do lançamento: o primeiro cadastrado cujo trecho aparece no
   * plano de contas ou no histórico.
   */
  private fornecedorDe(
    plano: string,
    historico: string | null,
    fornecedores: CodefFornecedor[],
  ): CodefFornecedor | null {
    const texto = normalizarPlano(`${plano} ${historico ?? ""}`);
    return (
      fornecedores.find((f) =>
        f.contem
          .split(",")
          .map((t) => normalizarPlano(t))
          .some((t) => t && texto.includes(t)),
      ) ?? null
    );
  }

  /**
   * Decide o crédito de CBS/IBS de um lançamento.
   *
   * Ordem: regra gravada com histórico, fornecedor (quando ele tem crédito
   * definido), regra gravada do plano, palpite do plano (`CREDITOS_PADRAO`,
   * que pode dizer "a definir"), palpite da coluna do CODEF em que o
   * lançamento caiu.
   */
  private classificarCredito(
    plano: string,
    historico: string | null,
    categoria: CategoriaCodef | null,
    regras: CodefPlanoConta[],
    fornecedor: CodefFornecedor | null,
  ): {
    credito: CreditoIbsCbs | null;
    origem: PlanoApurado["creditoOrigem"];
  } {
    const planoNorm = normalizarPlano(plano);
    const historicoNorm = normalizarPlano(historico ?? "");

    const doPlano = regras.filter(
      (r) =>
        r.credito_ibs_cbs && normalizarPlano(r.plano_contas) === planoNorm,
    );

    const porHistorico = doPlano.find(
      (r) =>
        r.historico_contem &&
        historicoNorm.includes(normalizarPlano(r.historico_contem)),
    );
    if (porHistorico?.credito_ibs_cbs)
      return { credito: porHistorico.credito_ibs_cbs, origem: "manual" };

    if (fornecedor?.credito_ibs_cbs)
      return { credito: fornecedor.credito_ibs_cbs, origem: "fornecedor" };

    const geral = doPlano.find((r) => !r.historico_contem);
    if (geral?.credito_ibs_cbs)
      return { credito: geral.credito_ibs_cbs, origem: "manual" };

    const padrao =
      planoNorm in CREDITOS_PADRAO
        ? CREDITOS_PADRAO[planoNorm]
        : categoria
          ? CREDITO_POR_CATEGORIA[categoria]
          : null;

    return padrao
      ? { credito: padrao, origem: "padrao" }
      : { credito: null, origem: "nao_classificado" };
  }

  /** Campo de `LinhaMes` que soma cada categoria de crédito. */
  private campoDoCredito(credito: CreditoIbsCbs | null): CampoValor {
    return (
      COLUNAS_CREDITO.find((c) => c.credito === credito)?.campo ??
      "creditoNaoClassificado"
    );
  }

  /** Campo de `LinhaMes` que recebe cada categoria. */
  private campoDa(categoria: CategoriaCodef): CampoValor {
    const mapa: Partial<Record<CategoriaCodef, CampoValor>> = {
      pessoal: "pessoal",
      link: "link",
      manutencao: "manutencao",
      aluguel: "aluguel",
      energia: "energia",
      marketing: "marketing",
      outras: "outras",
      tributo_das: "tributoDas",
      tributo_outros: "tributoOutros",
      capex: "capex",
      financeiro: "financeiro",
    };
    return mapa[categoria] ?? "outras";
  }

  /** Aplica as fórmulas da planilha depois que os totais estão somados. */
  private aplicarFormulas(linha: LinhaMes, tributos: BaseTributos): void {
    linha.rol = cent(linha.rob - linha.descontos);
    linha.totalDespesas = cent(
      COLUNAS_DESPESA.reduce((soma, c) => soma + linha[this.campoDa(c)], 0),
    );
    linha.ebitda = cent(linha.rol - linha.totalDespesas);
    linha.cargaTributaria =
      tributos === "das"
        ? linha.tributoDas
        : cent(linha.tributoDas + linha.tributoOutros);
    linha.dividaLiquida = cent(linha.emprestimos - linha.caixa);
  }

  private linhaVazia(mes: number, nome: string): LinhaMes {
    return {
      mes,
      nome,
      rob: 0,
      descontos: 0,
      rol: 0,
      pessoal: 0,
      link: 0,
      manutencao: 0,
      aluguel: 0,
      energia: 0,
      marketing: 0,
      outras: 0,
      totalDespesas: 0,
      ebitda: 0,
      tributoDas: 0,
      tributoOutros: 0,
      cargaTributaria: 0,
      emprestimos: 0,
      caixa: 0,
      dividaLiquida: 0,
      capex: 0,
      financeiro: 0,
      naoClassificado: 0,
      creditoCheio: 0,
      creditoReduzidoAluguel: 0,
      creditoRegimeEspecifico: 0,
      semCredito: 0,
      creditoNaoClassificado: 0,
      creditoFornecedorSimples: 0,
      creditoFornecedorSemNota: 0,
      baseCreditoIcms: 0,
      manualPreenchido: false,
      fechado: false,
      observacao: null,
    };
  }

  /**
   * Total do ano.
   *
   * Dívida e caixa não são somados: são saldo, não fluxo. A planilha usa o
   * saldo de dezembro, e é isso que aparece aqui — de dezembro, ou do último
   * mês que alguém preencheu.
   */
  private somarAno(meses: LinhaMes[], tributos: BaseTributos): LinhaMes {
    const total = this.linhaVazia(0, "Total do ano");

    const fluxo: CampoValor[] = [
      "rob",
      "descontos",
      "pessoal",
      "link",
      "manutencao",
      "aluguel",
      "energia",
      "marketing",
      "outras",
      "tributoDas",
      "tributoOutros",
      "capex",
      "financeiro",
      "naoClassificado",
      "creditoCheio",
      "creditoReduzidoAluguel",
      "creditoRegimeEspecifico",
      "semCredito",
      "creditoNaoClassificado",
      "creditoFornecedorSimples",
      "creditoFornecedorSemNota",
      "baseCreditoIcms",
    ];

    for (const linha of meses)
      for (const campo of fluxo)
        total[campo] = cent(total[campo] + linha[campo]);

    const ultimoPreenchido = [...meses]
      .reverse()
      .find((m) => m.manualPreenchido);
    total.emprestimos = ultimoPreenchido?.emprestimos ?? 0;
    total.caixa = ultimoPreenchido?.caixa ?? 0;
    total.manualPreenchido = Boolean(ultimoPreenchido);

    this.aplicarFormulas(total, tributos);
    return total;
  }

  /**
   * Erro claro quando um dos bancos ainda não subiu. Sem isso o TypeORM
   * responde "No metadata for ..." e ninguém liga o problema à conexão.
   */
  private exigirBancos(): void {
    if (!MkauthSource.isInitialized)
      throw new Error(
        "Sem conexão com o MKAuth. Tente novamente em instantes.",
      );
    if (!AppDataSource.isInitialized)
      throw new Error("Sem conexão com o banco do sistema.");
  }
}

export default new CodefService();
