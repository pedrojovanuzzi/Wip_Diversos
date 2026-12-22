import AppDataSource from "../database/DataSource";

/** De onde veio a solicitação que pediu a consulta. */
export type OrigemConsultaCpf = "bot" | "web";

/**
 * Soma +1 nas consultas de CPF (tabela `consultas_cpf`, com data e hora).
 * Nunca derruba a consulta: se a tabela não existir ainda (migração não
 * rodou), só avisa no log.
 */
export async function registrarConsultaCpf(dados: {
  origem: OrigemConsultaCpf;
  manual: boolean;
  sucesso: boolean;
  solicitacaoId: number | null;
}): Promise<void> {
  try {
    await AppDataSource.query(
      "INSERT INTO `consultas_cpf` (`origem`, `manual`, `sucesso`, `solicitacao_id`) VALUES (?, ?, ?, ?)",
      [dados.origem, dados.manual ? 1 : 0, dados.sucesso ? 1 : 0, dados.solicitacaoId],
    );
  } catch (error) {
    console.error(
      "[ConsultasCpf] Não registrou a consulta (rodou a migração CreateConsultasCpf?):",
      (error as Error).message,
    );
  }
}

export interface TotalConsultasCpf {
  /** AAAA-MM */
  mes: string;
  total: number;
  bot: number;
  web: number;
  manuais: number;
  falhas: number;
}

/** Contagem das consultas de um mês (`mes` no formato AAAA-MM). */
export async function contarConsultasCpf(mes: string): Promise<TotalConsultasCpf> {
  const [ano, m] = mes.split("-").map(Number);
  const inicio = `${ano}-${String(m).padStart(2, "0")}-01`;
  const [linha] = await AppDataSource.query(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(origem = 'bot'), 0) AS bot,
            COALESCE(SUM(origem = 'web'), 0) AS web,
            COALESCE(SUM(manual = 1), 0) AS manuais,
            COALESCE(SUM(sucesso = 0), 0) AS falhas
       FROM consultas_cpf
      WHERE consultado_em >= ? AND consultado_em < ? + INTERVAL 1 MONTH`,
    [inicio, inicio],
  );
  return {
    mes: `${ano}-${String(m).padStart(2, "0")}`,
    total: Number(linha?.total || 0),
    bot: Number(linha?.bot || 0),
    web: Number(linha?.web || 0),
    manuais: Number(linha?.manuais || 0),
    falhas: Number(linha?.falhas || 0),
  };
}
