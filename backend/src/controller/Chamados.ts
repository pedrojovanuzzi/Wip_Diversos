import { Request, Response } from "express";
import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import { ChamadosEntities } from "../entities/ChamadosEntities";
import { ClientesEntities } from "../entities/ClientesEntities";
import { FuncionariosEntities } from "../entities/FuncionariosEntities";
import { SisMsg } from "../entities/SisMsg";
import { SelectQueryBuilder } from "typeorm";
import crypto from "crypto";
import {
  agoraMk,
  autorDe,
  dois,
  ErroDeUso,
  registrarAtividade,
  usuarioDe,
} from "../services/mkauthTitulos";
import { marcarConcluido } from "../services/chamadoConcluido";
import {
  chamadosComOutro,
  gravarOutrosTecnicos,
  juntarTecnicos,
  outrosTecnicos,
  tecnicosDoCorpo,
} from "../services/chamadoTecnicos";
import notificacaoApp from "../services/NotificacaoAppService";
import { enderecosDoCliente } from "../services/notificacaoAppDetalhes";
import Whatsapp from "./Whatsapp";
import { modeloDoAssunto, montarTexto, numeroWhatsapp } from "../services/whatsappModelos";
import { CHAMADOS_DESDE, enviarComRegistro, erroDaMeta, ultimosAvisos } from "../services/chamadoAvisos";
import { limparVariavel } from "../services/monitorRedeAvisos";

type CategoryTotals = {
  instalacao: number;
  renovacao: number;
  migracao: number;
  mudanca: number;
  troca: number;
  cancelamento: number;
};

type CategoryGrowth = Record<keyof CategoryTotals, number | null>;

const emptyTotals = (): CategoryTotals => ({
  instalacao: 0,
  renovacao: 0,
  migracao: 0,
  mudanca: 0,
  troca: 0,
  cancelamento: 0,
});

const emptyGrowth = (): CategoryGrowth => ({
  instalacao: null,
  renovacao: null,
  migracao: null,
  mudanca: null,
  troca: null,
  cancelamento: null,
});

const parseTotals = (raw: any): CategoryTotals => ({
  instalacao: Number(raw?.instalacao || 0),
  renovacao: Number(raw?.renovacao || 0),
  migracao: Number(raw?.migracao || 0),
  mudanca: Number(raw?.mudanca || 0),
  troca: Number(raw?.troca || 0),
  cancelamento: Number(raw?.cancelamento || 0),
});

const sumTotals = (a: CategoryTotals, b: CategoryTotals): CategoryTotals => ({
  instalacao: a.instalacao + b.instalacao,
  renovacao: a.renovacao + b.renovacao,
  migracao: a.migracao + b.migracao,
  mudanca: a.mudanca + b.mudanca,
  troca: a.troca + b.troca,
  cancelamento: a.cancelamento + b.cancelamento,
});

const addCategorySums = (
  qb: SelectQueryBuilder<ChamadosEntities>,
): SelectQueryBuilder<ChamadosEntities> =>
  qb
    .addSelect(
      "SUM(CASE WHEN chamado.assunto LIKE '%Instala%' AND chamado.assunto NOT LIKE '%INSTALACAO INTERNA DO CLIENTE%' AND chamado.assunto NOT LIKE '%INSTALACAO TEMPORARIA%' AND chamado.assunto NOT LIKE '%INSTALACAO WIFI ESTENDIDO%' AND chamado.assunto NOT LIKE '%NAO HA POSSIBILIDADE DE INSTALACAO/CANCELAMENTO%' AND chamado.assunto NOT LIKE '%INSTALACAO DECO%' AND chamado.assunto NOT LIKE '%INSTALACAO FEIRA DA LUA%' THEN 1 ELSE 0 END)",
      "instalacao",
    )
    .addSelect(
      "SUM(CASE WHEN chamado.assunto LIKE '%Renova%' THEN 1 ELSE 0 END)",
      "renovacao",
    )
    .addSelect(
      "SUM(CASE WHEN chamado.assunto LIKE '%Migra%' THEN 1 ELSE 0 END)",
      "migracao",
    )
    .addSelect(
      "SUM(CASE WHEN chamado.assunto LIKE '%Mudan%' THEN 1 ELSE 0 END)",
      "mudanca",
    )
    .addSelect(
      "SUM(CASE WHEN chamado.assunto LIKE '%Troca%' THEN 1 ELSE 0 END)",
      "troca",
    )
    .addSelect(
      "SUM(CASE WHEN chamado.assunto LIKE '%Cancela%' THEN 1 ELSE 0 END)",
      "cancelamento",
    );

const growthPct = (current: number, previous: number): number | null => {
  if (previous === 0) return current === 0 ? 0 : null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
};

const computeGrowth = (
  current: CategoryTotals,
  previous: CategoryTotals,
): CategoryGrowth => ({
  instalacao: growthPct(current.instalacao, previous.instalacao),
  renovacao: growthPct(current.renovacao, previous.renovacao),
  migracao: growthPct(current.migracao, previous.migracao),
  mudanca: growthPct(current.mudanca, previous.mudanca),
  troca: growthPct(current.troca, previous.troca),
  cancelamento: growthPct(current.cancelamento, previous.cancelamento),
});

const cancellationRate = (t: CategoryTotals): number | null =>
  t.instalacao === 0
    ? null
    : Number(((t.cancelamento / t.instalacao) * 100).toFixed(2));

/** A fila de chamados considera só os abertos a partir desta data. */
const FILA_DESDE = CHAMADOS_DESDE;

/** A fila só mostra chamados de clientes com cadastro ativo no MK-Auth. */
const CLIENTE_ATIVO = `EXISTS (SELECT 1 FROM sis_cliente ca
                         WHERE ca.login = s.login AND ca.cli_ativado = 's')`;

/** Prioridades do chamado, escritas como o MK-Auth grava (suporte_alt). */
const PRIORIDADES_MK = ["baixa", "normal", "alta", "Critica"];
/** Alta ou crítica: a fila conta há quanto tempo o cliente espera. */
const ehUrgente = (p: unknown) => ["alta", "critica"].includes(String(p ?? "").toLowerCase());

/** "2026-12-21T14:30" (datetime-local) -> "2026-12-21 14:30:00"; null se inválida. */
function dataHoraMk(v: unknown): string | null {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const [a, me, d, h, mi] = m.slice(1, 6).map(Number);
  const dt = new Date(a, me - 1, d);
  // recusa 31/02, 25:00 etc.
  if (dt.getMonth() !== me - 1 || dt.getDate() !== d || h > 23 || mi > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`;
}
const dataHoraBr = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;

/** "aaaa-mm-dd" que existe no calendário. */
const ehData = (s: string) => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  return !!d && !isNaN(d.getTime()) && d.toISOString().startsWith(s);
};

class Chamados {
  public async showMonth(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);
    const currentDate = new Date();
    const firstDayOfMonth = new Date(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      1,
    );
    const lastDayOfMonth = new Date(
      currentDate.getFullYear(),
      currentDate.getMonth() + 1,
      0,
      23,
      59,
      59,
    );

    const ClientRepository = MkauthSource.getRepository(ClientesEntities);

    const ClientsDisabled = await ClientRepository.find({
      where: { cli_ativado: "n" },
      select: ["login"],
    });

    const disabledLogins = ClientsDisabled.map((client) => client.login);

    try {
      const Dados = await MkRepository.createQueryBuilder("chamado")
        .select("chamado.login")
        .addSelect("COUNT(chamado.id)", "totalChamados")
        .where("chamado.abertura BETWEEN :start AND :end", {
          start: firstDayOfMonth,
          end: lastDayOfMonth,
        })
        .andWhere("chamado.login != 'noc'")
        .andWhere("chamado.login NOT IN (:...disabledLogins)", {
          disabledLogins,
        })
        .groupBy("chamado.login")
        .orderBy("totalChamados", "DESC")
        .limit(10)
        .getRawMany();

      res.status(200).json(Dados);
    } catch (error) {
      res.status(500).json({ errors: [{ msg: "Ocorreu um Erro" }] });
    }
  }

  public async showYear(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);
    const currentDate = new Date();
    const firstDayOfYear = new Date(currentDate.getFullYear(), 0, 1);
    const lastDayOfYear = new Date(
      currentDate.getFullYear(),
      11,
      31,
      23,
      59,
      59,
    );

    const ClientRepository = MkauthSource.getRepository(ClientesEntities);

    const ClientsDisabled = await ClientRepository.find({
      where: { cli_ativado: "n" },
      select: ["login"],
    });

    const disabledLogins = ClientsDisabled.map((client) => client.login);

    try {
      const Dados = await MkRepository.createQueryBuilder("chamado")
        .select("chamado.login")
        .addSelect("COUNT(chamado.id)", "totalChamados")
        .where("(chamado.abertura BETWEEN :start AND :end)", {
          start: firstDayOfYear,
          end: lastDayOfYear,
        })
        .andWhere("chamado.login != 'noc'")
        .andWhere("chamado.login NOT IN (:...disabledLogins)", {
          disabledLogins,
        })
        .groupBy("chamado.login")
        .orderBy("totalChamados", "DESC")
        .limit(10)
        .getRawMany();

      res.status(200).json(Dados);
    } catch (error) {
      res.status(500).json({ errors: [{ msg: "Ocorreu um Erro" }] });
    }
  }

  public async showAll(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);

    const ClientRepository = MkauthSource.getRepository(ClientesEntities);

    const ClientsDisabled = await ClientRepository.find({
      where: { cli_ativado: "n" },
      select: ["login"],
    });

    const disabledLogins = ClientsDisabled.map((client) => client.login);

    try {
      const Dados = await MkRepository.createQueryBuilder("chamado")
        .select("chamado.login")
        .where("chamado.login != 'noc'")
        .andWhere("chamado.login NOT IN (:...disabledLogins)", {
          disabledLogins,
        })
        .addSelect("COUNT(chamado.id)", "totalChamados")
        .groupBy("chamado.login")
        .orderBy("totalChamados", "DESC")
        .limit(10)
        .getRawMany();

      res.status(200).json(Dados);
    } catch (error) {
      res.status(500).json({ errors: [{ msg: "Ocorreu um Erro" }] });
    }
  }

  public async returnMonth(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);

    const currentDate = new Date();
    const firstDayOfMonth = new Date(
      currentDate.getFullYear(),
      currentDate.getMonth(),
      1,
    );
    const lastDayOfMonth = new Date(
      currentDate.getFullYear(),
      currentDate.getMonth() + 1,
      0,
      23,
      59,
      59,
    );

    try {
      const Dados = await MkRepository.createQueryBuilder("chamado")
        .select("func.nome", "tecnicoNome")
        .addSelect("COUNT(chamado.id)", "totalChamados")
        .innerJoin(FuncionariosEntities, "func", "chamado.tecnico = func.id")
        .where("chamado.abertura BETWEEN :start AND :end", {
          start: firstDayOfMonth,
          end: lastDayOfMonth,
        })
        .andWhere("chamado.login != 'noc'")
        .andWhere("chamado.tecnico != 0")
        .groupBy("func.nome")
        .orderBy("totalChamados", "DESC")
        .limit(10)
        .getRawMany();

      res.status(200).json(Dados);
    } catch (error) {
      res.status(500).json({ errors: [{ msg: "Ocorreu um Erro" }] });
    }
  }

  public async returnYear(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);

    const currentDate = new Date();
    const firstDayOfYear = new Date(currentDate.getFullYear(), 0, 1);
    const lastDayOfYear = new Date(
      currentDate.getFullYear(),
      11,
      31,
      23,
      59,
      59,
    );

    try {
      const Dados = await MkRepository.createQueryBuilder("chamado")
        .select("func.nome", "tecnicoNome")
        .addSelect("COUNT(chamado.id)", "totalChamados")
        .innerJoin(FuncionariosEntities, "func", "chamado.tecnico = func.id")
        .where("chamado.abertura BETWEEN :start AND :end", {
          start: firstDayOfYear,
          end: lastDayOfYear,
        })
        .andWhere("chamado.login != 'noc'")
        .andWhere("chamado.tecnico != 0")
        .groupBy("func.nome")
        .orderBy("totalChamados", "DESC")
        .limit(10)
        .getRawMany();

      res.status(200).json(Dados);
    } catch (error) {
      res.status(500).json({ errors: [{ msg: "Ocorreu um Erro" }] });
    }
  }

  public async getInstallationStats(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);
    const { month, year } = req.query;

    if (!month || !year) {
      res.status(400).json({ message: "Mês e Ano são obrigatórios." });
      return;
    }

    const m = Number(month) - 1;
    const y = Number(year);

    const firstDay = new Date(y, m, 1);
    const lastDay = new Date(y, m + 1, 0, 23, 59, 59);
    const daysInMonth = lastDay.getDate();

    const firstDayOfYear = new Date(y, 0, 1);
    const lastDayOfYear = new Date(y, 11, 31, 23, 59, 59);

    const prevMonthFirst = new Date(y, m - 1, 1);
    const prevMonthLast = new Date(y, m, 0, 23, 59, 59);

    const prevYearSameMonthFirst = new Date(y - 1, m, 1);
    const prevYearSameMonthLast = new Date(y - 1, m + 1, 0, 23, 59, 59);

    const prevYearFirst = new Date(y - 1, 0, 1);
    const prevYearLast = new Date(y - 1, 11, 31, 23, 59, 59);

    const totalsInRange = (start: Date, end: Date) =>
      addCategorySums(
        MkRepository.createQueryBuilder("chamado").select(
          "COUNT(chamado.id)",
          "totalRegistros",
        ),
      )
        .where("chamado.abertura BETWEEN :start AND :end", { start, end })
        .getRawOne();

    try {
      const stats = await addCategorySums(
        MkRepository.createQueryBuilder("chamado").select(
          "DAY(chamado.abertura)",
          "day",
        ),
      )
        .where("chamado.abertura BETWEEN :start AND :end", {
          start: firstDay,
          end: lastDay,
        })
        .groupBy("day")
        .orderBy("day", "ASC")
        .getRawMany();

      const [yearRaw, prevMonthRaw, prevYearSameMonthRaw, prevYearRaw] =
        await Promise.all([
          totalsInRange(firstDayOfYear, lastDayOfYear),
          totalsInRange(prevMonthFirst, prevMonthLast),
          totalsInRange(prevYearSameMonthFirst, prevYearSameMonthLast),
          totalsInRange(prevYearFirst, prevYearLast),
        ]);

      const formattedStats = stats.map((item: any) => ({
        day: Number(item.day),
        instalacao: Number(item.instalacao),
        renovacao: Number(item.renovacao),
        migracao: Number(item.migracao),
        mudanca: Number(item.mudanca),
        troca: Number(item.troca),
        cancelamento: Number(item.cancelamento),
      }));

      const totals = formattedStats.reduce<CategoryTotals>(
        (acc, curr) =>
          sumTotals(acc, {
            instalacao: curr.instalacao,
            renovacao: curr.renovacao,
            migracao: curr.migracao,
            mudanca: curr.mudanca,
            troca: curr.troca,
            cancelamento: curr.cancelamento,
          }),
        emptyTotals(),
      );

      const yearTotals = parseTotals(yearRaw);
      const prevMonthTotals = parseTotals(prevMonthRaw);
      const prevYearSameMonthTotals = parseTotals(prevYearSameMonthRaw);
      const prevYearTotals = parseTotals(prevYearRaw);

      const peakInstallDay = formattedStats.reduce<
        { day: number; total: number } | null
      >((best, curr) => {
        if (!best || curr.instalacao > best.total) {
          return { day: curr.day, total: curr.instalacao };
        }
        return best;
      }, null);

      const lowInstallDay = formattedStats.reduce<
        { day: number; total: number } | null
      >((worst, curr) => {
        if (!worst || curr.instalacao < worst.total) {
          return { day: curr.day, total: curr.instalacao };
        }
        return worst;
      }, null);

      const performance = {
        daysInMonth,
        activeDays: formattedStats.length,
        avgPerDay: {
          instalacao: Number((totals.instalacao / daysInMonth).toFixed(2)),
          renovacao: Number((totals.renovacao / daysInMonth).toFixed(2)),
          cancelamento: Number((totals.cancelamento / daysInMonth).toFixed(2)),
        },
        peakInstallDay,
        lowInstallDay,
        netGrowth: {
          month: totals.instalacao - totals.cancelamento,
          year: yearTotals.instalacao - yearTotals.cancelamento,
          previousMonth: prevMonthTotals.instalacao - prevMonthTotals.cancelamento,
          previousYearSameMonth:
            prevYearSameMonthTotals.instalacao -
            prevYearSameMonthTotals.cancelamento,
          previousYear: prevYearTotals.instalacao - prevYearTotals.cancelamento,
        },
        cancellationRate: {
          month: cancellationRate(totals),
          year: cancellationRate(yearTotals),
          previousMonth: cancellationRate(prevMonthTotals),
          previousYearSameMonth: cancellationRate(prevYearSameMonthTotals),
          previousYear: cancellationRate(prevYearTotals),
        },
      };

      res.status(200).json({
        stats: formattedStats,
        totals,
        yearTotals,
        comparisons: {
          previousMonth: {
            range: {
              start: prevMonthFirst.toISOString(),
              end: prevMonthLast.toISOString(),
            },
            totals: prevMonthTotals,
            growth: computeGrowth(totals, prevMonthTotals),
          },
          previousYearSameMonth: {
            range: {
              start: prevYearSameMonthFirst.toISOString(),
              end: prevYearSameMonthLast.toISOString(),
            },
            totals: prevYearSameMonthTotals,
            growth: computeGrowth(totals, prevYearSameMonthTotals),
          },
          previousYear: {
            range: {
              start: prevYearFirst.toISOString(),
              end: prevYearLast.toISOString(),
            },
            totals: prevYearTotals,
            growth: computeGrowth(yearTotals, prevYearTotals),
          },
        },
        performance,
        month: m + 1,
        year: y,
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({ message: "Erro ao buscar estatísticas." });
    }
  }

  public async getInstallationMonthlyTrend(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);
    const { year } = req.query;

    if (!year) {
      res.status(400).json({ message: "Ano é obrigatório." });
      return;
    }

    const y = Number(year);
    const currentYearStart = new Date(y, 0, 1);
    const currentYearEnd = new Date(y, 11, 31, 23, 59, 59);
    const previousYearStart = new Date(y - 1, 0, 1);
    const previousYearEnd = new Date(y - 1, 11, 31, 23, 59, 59);

    const buildMonthlyQuery = (start: Date, end: Date) =>
      addCategorySums(
        MkRepository.createQueryBuilder("chamado").select(
          "MONTH(chamado.abertura)",
          "month",
        ),
      )
        .where("chamado.abertura BETWEEN :start AND :end", { start, end })
        .groupBy("month")
        .orderBy("month", "ASC")
        .getRawMany();

    try {
      const [currentRows, previousRows] = await Promise.all([
        buildMonthlyQuery(currentYearStart, currentYearEnd),
        buildMonthlyQuery(previousYearStart, previousYearEnd),
      ]);

      const buildSeries = (rows: any[]) => {
        const series: ({ month: number } & CategoryTotals)[] = Array.from(
          { length: 12 },
          (_, i) => ({ month: i + 1, ...emptyTotals() }),
        );
        rows.forEach((row) => {
          const idx = Number(row.month) - 1;
          if (idx >= 0 && idx < 12) {
            series[idx] = { month: idx + 1, ...parseTotals(row) };
          }
        });
        return series;
      };

      const currentSeries = buildSeries(currentRows);
      const previousSeries = buildSeries(previousRows);

      const toTotals = (
        row: { month: number } & CategoryTotals,
      ): CategoryTotals => ({
        instalacao: row.instalacao,
        renovacao: row.renovacao,
        migracao: row.migracao,
        mudanca: row.mudanca,
        troca: row.troca,
        cancelamento: row.cancelamento,
      });

      const monthOverMonth = currentSeries.map((curr, i) => ({
        month: curr.month,
        growth:
          i === 0
            ? emptyGrowth()
            : computeGrowth(toTotals(curr), toTotals(currentSeries[i - 1])),
      }));

      const yearOverYear = currentSeries.map((curr, i) => ({
        month: curr.month,
        growth: computeGrowth(toTotals(curr), toTotals(previousSeries[i])),
      }));

      const currentYearTotals = currentSeries.reduce<CategoryTotals>(
        (acc, curr) => sumTotals(acc, toTotals(curr)),
        emptyTotals(),
      );
      const previousYearTotals = previousSeries.reduce<CategoryTotals>(
        (acc, curr) => sumTotals(acc, toTotals(curr)),
        emptyTotals(),
      );

      const cumulativeCurrent: { month: number; totals: CategoryTotals }[] = [];
      currentSeries.reduce<CategoryTotals>((acc, curr) => {
        const next = sumTotals(acc, toTotals(curr));
        cumulativeCurrent.push({ month: curr.month, totals: next });
        return next;
      }, emptyTotals());

      const cumulativePrevious: { month: number; totals: CategoryTotals }[] = [];
      previousSeries.reduce<CategoryTotals>((acc, curr) => {
        const next = sumTotals(acc, toTotals(curr));
        cumulativePrevious.push({ month: curr.month, totals: next });
        return next;
      }, emptyTotals());

      const movingAverage = currentSeries.map((curr, i) => {
        const windowStart = Math.max(0, i - 2);
        const window = currentSeries.slice(windowStart, i + 1);
        const avg = window.reduce<CategoryTotals>(
          (acc, row) => sumTotals(acc, toTotals(row)),
          emptyTotals(),
        );
        const n = window.length;
        return {
          month: curr.month,
          instalacao: Number((avg.instalacao / n).toFixed(2)),
          cancelamento: Number((avg.cancelamento / n).toFixed(2)),
        };
      });

      const today = new Date();
      const cutoffMonth =
        y === today.getFullYear() ? today.getMonth() + 1 : 12;

      const currentComparableTotals = currentSeries
        .slice(0, cutoffMonth)
        .reduce<CategoryTotals>(
          (acc, row) => sumTotals(acc, toTotals(row)),
          emptyTotals(),
        );
      const previousComparableTotals = previousSeries
        .slice(0, cutoffMonth)
        .reduce<CategoryTotals>(
          (acc, row) => sumTotals(acc, toTotals(row)),
          emptyTotals(),
        );

      res.status(200).json({
        year: y,
        currentYear: {
          totals: currentYearTotals,
          monthly: currentSeries,
          cumulative: cumulativeCurrent,
        },
        previousYear: {
          year: y - 1,
          totals: previousYearTotals,
          monthly: previousSeries,
          cumulative: cumulativePrevious,
        },
        comparisons: {
          yearGrowth: computeGrowth(
            currentComparableTotals,
            previousComparableTotals,
          ),
          yearGrowthFullYear: computeGrowth(
            currentYearTotals,
            previousYearTotals,
          ),
          monthOverMonth,
          yearOverYear,
          cutoffMonth,
          comparableTotals: {
            current: currentComparableTotals,
            previous: previousComparableTotals,
          },
        },
        movingAverage,
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({ message: "Erro ao buscar tendência mensal." });
    }
  }

  public async getInstallationYearlyComparison(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);
    const yearsRequested = Number(req.query.years ?? 5);
    const yearsToShow = Math.min(
      Math.max(Number.isFinite(yearsRequested) ? yearsRequested : 5, 1),
      10,
    );

    const today = new Date();
    const currentYear = today.getFullYear();
    const todayMonth = today.getMonth() + 1;
    const todayDay = today.getDate();
    const startYear = currentYear - yearsToShow + 1;
    const rangeStart = new Date(startYear, 0, 1);
    const rangeEnd = new Date(currentYear, 11, 31, 23, 59, 59);

    try {
      const [rows, ytdRows] = await Promise.all([
        addCategorySums(
          MkRepository.createQueryBuilder("chamado").select(
            "YEAR(chamado.abertura)",
            "year",
          ),
        )
          .where("chamado.abertura BETWEEN :start AND :end", {
            start: rangeStart,
            end: rangeEnd,
          })
          .groupBy("year")
          .orderBy("year", "ASC")
          .getRawMany(),
        addCategorySums(
          MkRepository.createQueryBuilder("chamado").select(
            "YEAR(chamado.abertura)",
            "year",
          ),
        )
          .where(
            "chamado.abertura BETWEEN :start AND :end AND (MONTH(chamado.abertura) < :curMonth OR (MONTH(chamado.abertura) = :curMonth AND DAY(chamado.abertura) <= :curDay))",
            {
              start: rangeStart,
              end: rangeEnd,
              curMonth: todayMonth,
              curDay: todayDay,
            },
          )
          .groupBy("year")
          .orderBy("year", "ASC")
          .getRawMany(),
      ]);

      const seriesMap = new Map<number, CategoryTotals>();
      rows.forEach((row) => {
        seriesMap.set(Number(row.year), parseTotals(row));
      });

      const ytdMap = new Map<number, CategoryTotals>();
      ytdRows.forEach((row) => {
        ytdMap.set(Number(row.year), parseTotals(row));
      });

      const series = Array.from({ length: yearsToShow }, (_, i) => {
        const year = startYear + i;
        const totals = seriesMap.get(year) ?? emptyTotals();
        return {
          year,
          totals,
          netGrowth: totals.instalacao - totals.cancelamento,
          cancellationRate: cancellationRate(totals),
        };
      });

      const seriesYtd = Array.from({ length: yearsToShow }, (_, i) => {
        const year = startYear + i;
        const totals = ytdMap.get(year) ?? emptyTotals();
        return {
          year,
          totals,
          netGrowth: totals.instalacao - totals.cancelamento,
          cancellationRate: cancellationRate(totals),
        };
      });

      const yearOverYear = series.map((curr, i) => ({
        year: curr.year,
        growth:
          i === 0
            ? emptyGrowth()
            : computeGrowth(curr.totals, series[i - 1].totals),
      }));

      const yearOverYearYtd = seriesYtd.map((curr, i) => ({
        year: curr.year,
        growth:
          i === 0
            ? emptyGrowth()
            : computeGrowth(curr.totals, seriesYtd[i - 1].totals),
      }));

      const firstYtdTotals = seriesYtd[0]?.totals ?? emptyTotals();
      const lastYtdTotals =
        seriesYtd[seriesYtd.length - 1]?.totals ?? emptyTotals();
      const overallGrowth = computeGrowth(lastYtdTotals, firstYtdTotals);

      const firstYearTotals = series[0]?.totals ?? emptyTotals();
      const lastYearTotals =
        series[series.length - 1]?.totals ?? emptyTotals();
      const overallGrowthFullYear = computeGrowth(
        lastYearTotals,
        firstYearTotals,
      );

      const averagePerYear: CategoryTotals = {
        instalacao: Number(
          (
            series.reduce((acc, s) => acc + s.totals.instalacao, 0) /
            yearsToShow
          ).toFixed(2),
        ),
        renovacao: Number(
          (
            series.reduce((acc, s) => acc + s.totals.renovacao, 0) /
            yearsToShow
          ).toFixed(2),
        ),
        migracao: Number(
          (
            series.reduce((acc, s) => acc + s.totals.migracao, 0) / yearsToShow
          ).toFixed(2),
        ),
        mudanca: Number(
          (
            series.reduce((acc, s) => acc + s.totals.mudanca, 0) / yearsToShow
          ).toFixed(2),
        ),
        troca: Number(
          (
            series.reduce((acc, s) => acc + s.totals.troca, 0) / yearsToShow
          ).toFixed(2),
        ),
        cancelamento: Number(
          (
            series.reduce((acc, s) => acc + s.totals.cancelamento, 0) /
            yearsToShow
          ).toFixed(2),
        ),
      };

      res.status(200).json({
        startYear,
        endYear: currentYear,
        yearsShown: yearsToShow,
        ytdReference: { month: todayMonth, day: todayDay },
        series,
        seriesYtd,
        yearOverYear,
        yearOverYearYtd,
        overallGrowth,
        overallGrowthFullYear,
        averagePerYear,
      });
    } catch (error) {
      console.error(error);
      res.status(500).json({ message: "Erro ao buscar comparação anual." });
    }
  }

  public async getClientesAtivadosComparison(req: Request, res: Response) {
    const ClientRepository = MkauthSource.getRepository(ClientesEntities);

    const startYear = 2022;
    const today = new Date();
    const currentYear = today.getFullYear();

    try {
      const years = currentYear - startYear + 1;
      const snapshots = await Promise.all(
        Array.from({ length: years }, async (_, i) => {
          const year = startYear + i;
          const isCurrent = year === currentYear;
          const snapshotDate = isCurrent
            ? today
            : new Date(year, 11, 31, 23, 59, 59);
          const yearStart = new Date(year, 0, 1);
          const yearEnd = isCurrent
            ? today
            : new Date(year, 11, 31, 23, 59, 59);

          const [ativosRow, desativadosRow] = await Promise.all([
            ClientRepository.createQueryBuilder("cliente")
              .select("COUNT(cliente.id)", "total")
              .where("cliente.data_ins IS NOT NULL")
              .andWhere("cliente.data_ins <= :snapshot", {
                snapshot: snapshotDate,
              })
              .andWhere(
                "(cliente.data_desativacao > :snapshot OR (cliente.data_desativacao IS NULL AND cliente.cli_ativado = 's'))",
                { snapshot: snapshotDate },
              )
              .getRawOne(),
            ClientRepository.createQueryBuilder("cliente")
              .select("COUNT(cliente.id)", "total")
              .where("cliente.data_desativacao BETWEEN :start AND :end", {
                start: yearStart,
                end: yearEnd,
              })
              .getRawOne(),
          ]);

          return {
            year,
            total: Number(ativosRow?.total || 0),
            desativados: Number(desativadosRow?.total || 0),
          };
        }),
      );

      const series = snapshots;

      const yearOverYear = series.map((curr, i) => {
        if (i === 0) return { year: curr.year, growth: null };
        return {
          year: curr.year,
          growth: growthPct(curr.total, series[i - 1].total),
        };
      });

      const overallGrowth =
        series.length > 1
          ? growthPct(series[series.length - 1].total, series[0].total)
          : null;

      res.status(200).json({
        startYear,
        endYear: currentYear,
        series,
        yearOverYear,
        overallGrowth,
      });
    } catch (error) {
      console.error(error);
      res
        .status(500)
        .json({ message: "Erro ao buscar total de clientes por ano." });
    }
  }

  public async getAgentStats(req: Request, res: Response) {
    const MkRepository = MkauthSource.getRepository(ChamadosEntities);
    const { month, year } = req.query;

    if (!month || !year) {
      res.status(400).json({ message: "Mês e Ano são obrigatórios." });
      return;
    }

    const m = Number(month) - 1;
    const y = Number(year);

    const firstDay = new Date(y, m, 1);
    const lastDay = new Date(y, m + 1, 0, 23, 59, 59);

    try {
      const openedStats = await MkRepository.createQueryBuilder("chamado")
        .select("chamado.atendente", "agent")
        .addSelect("COUNT(chamado.id)", "opened")
        .where("chamado.abertura BETWEEN :start AND :end", {
          start: firstDay,
          end: lastDay,
        })
        .andWhere("chamado.atendente IS NOT NULL")
        .andWhere("chamado.atendente != ''")
        .groupBy("chamado.atendente")
        .getRawMany();

      const closedStats = await MkRepository.createQueryBuilder("chamado")
        .select("func.nome", "agent")
        .addSelect("COUNT(chamado.id)", "closed")
        .innerJoin(FuncionariosEntities, "func", "chamado.tecnico = func.id")
        .where("chamado.fechamento BETWEEN :start AND :end", {
          start: firstDay,
          end: lastDay,
        })
        .andWhere("chamado.status = 'fechado'")
        .groupBy("func.nome")
        .getRawMany();

      const agentMap = new Map<
        string,
        { agent: string; opened: number; closed: number }
      >();

      openedStats.forEach((stat) => {
        const agent = stat.agent;
        if (!agentMap.has(agent)) {
          agentMap.set(agent, { agent, opened: 0, closed: 0 });
        }
        agentMap.get(agent)!.opened += Number(stat.opened);
      });

      closedStats.forEach((stat) => {
        const agent = stat.agent;
        if (!agentMap.has(agent)) {
          agentMap.set(agent, { agent, opened: 0, closed: 0 });
        }
        agentMap.get(agent)!.closed += Number(stat.closed);
      });

      const result = Array.from(agentMap.values()).sort(
        (a, b) => b.closed - a.closed,
      );

      res.status(200).json(result);
    } catch (error) {
      console.error(error);
      res
        .status(500)
        .json({ message: "Erro ao buscar estatísticas por atendente." });
    }
  }


  public async getClientesAtivadosMensal(req: Request, res: Response) {
    try {
      const ClientRepository = MkauthSource.getRepository(ClientesEntities);
      const year = Number(req.query.year) || new Date().getFullYear();
      const today = new Date();
      const isCurrentYear = year === today.getFullYear();

      const snapshots = await Promise.all(
        Array.from({ length: 12 }, async (_, i) => {
          const monthIdx = i; // 0..11
          const endOfMonth = new Date(year, monthIdx + 1, 0, 23, 59, 59);
          const isFuture = endOfMonth > today;
          if (isFuture) {
            return { month: monthIdx + 1, total: null as number | null };
          }
          const snapshot =
            isCurrentYear && monthIdx === today.getMonth() ? today : endOfMonth;
          const row = await ClientRepository.createQueryBuilder("cliente")
            .select("COUNT(cliente.id)", "total")
            .where("cliente.data_ins IS NOT NULL")
            .andWhere("cliente.data_ins <= :snapshot", { snapshot })
            .andWhere(
              "(cliente.data_desativacao > :snapshot OR (cliente.data_desativacao IS NULL AND cliente.cli_ativado = 's'))",
              { snapshot },
            )
            .getRawOne();
          return { month: monthIdx + 1, total: Number(row?.total || 0) };
        }),
      );

      res.status(200).json({ year, series: snapshots });
    } catch (error) {
      console.error("Erro snapshots mensais de clientes:", error);
      res
        .status(500)
        .json({ message: "Erro ao buscar histórico mensal de clientes." });
    }
  }

  public async getInstallationMonthlyHistory(req: Request, res: Response) {
    try {
      const MkRepository = MkauthSource.getRepository(ChamadosEntities);
      const yearsRequested = Number(req.query.years ?? 5);
      const endYear = Number(
        req.query.endYear ?? new Date().getFullYear(),
      );
      const startYear = endYear - yearsRequested + 1;

      const start = new Date(startYear, 0, 1);
      const end = new Date(endYear, 11, 31, 23, 59, 59);

      const rows = await addCategorySums(
        MkRepository.createQueryBuilder("chamado")
          .select("YEAR(chamado.abertura)", "year")
          .addSelect("MONTH(chamado.abertura)", "month"),
      )
        .where("chamado.abertura BETWEEN :start AND :end", { start, end })
        .groupBy("year")
        .addGroupBy("month")
        .orderBy("year", "ASC")
        .addOrderBy("month", "ASC")
        .getRawMany();

      const years: Record<
        number,
        ({ month: number } & CategoryTotals)[]
      > = {};
      for (let y = startYear; y <= endYear; y++) {
        years[y] = Array.from({ length: 12 }, (_, i) => ({
          month: i + 1,
          ...emptyTotals(),
        }));
      }
      rows.forEach((row) => {
        const y = Number(row.year);
        const m = Number(row.month);
        if (years[y] && m >= 1 && m <= 12) {
          years[y][m - 1] = { month: m, ...parseTotals(row) };
        }
      });

      const series = Object.keys(years)
        .map((y) => Number(y))
        .sort((a, b) => a - b)
        .map((y) => ({ year: y, monthly: years[y] }));

      res.status(200).json({ startYear, endYear, series });
    } catch (error) {
      console.error("Erro histórico mensal:", error);
      res
        .status(500)
        .json({ message: "Erro ao buscar histórico mensal." });
    }
  }

  public async getInstallationAssuntosBreakdown(
    req: Request,
    res: Response,
  ) {
    try {
      const MkRepository = MkauthSource.getRepository(ChamadosEntities);
      const year = Number(req.query.year) || new Date().getFullYear();
      const firstDay = new Date(year, 0, 1);
      const lastDay = new Date(year, 11, 31, 23, 59, 59);

      const rows = await MkRepository.createQueryBuilder("chamado")
        .select("chamado.assunto", "assunto")
        .addSelect("COUNT(chamado.id)", "total")
        .where("chamado.abertura BETWEEN :start AND :end", {
          start: firstDay,
          end: lastDay,
        })
        .andWhere("chamado.assunto LIKE :p", { p: "%Instala%" })
        .andWhere("chamado.assunto NOT LIKE :e1", {
          e1: "%INSTALACAO INTERNA DO CLIENTE%",
        })
        .andWhere("chamado.assunto NOT LIKE :e2", {
          e2: "%INSTALACAO TEMPORARIA%",
        })
        .andWhere("chamado.assunto NOT LIKE :e3", {
          e3: "%INSTALACAO WIFI ESTENDIDO%",
        })
        .andWhere("chamado.assunto NOT LIKE :e4", {
          e4: "%NAO HA POSSIBILIDADE DE INSTALACAO/CANCELAMENTO%",
        })
        .andWhere("chamado.assunto NOT LIKE :e5", {
          e5: "%INSTALACAO DECO%",
        })
        .andWhere("chamado.assunto NOT LIKE :e6", {
          e6: "%INSTALACAO FEIRA DA LUA%",
        })
        .groupBy("chamado.assunto")
        .orderBy("total", "DESC")
        .getRawMany();

      const breakdown = rows.map((r) => ({
        assunto: r.assunto,
        total: Number(r.total),
      }));
      const totalCount = breakdown.reduce((acc, r) => acc + r.total, 0);

      res.status(200).json({ year, totalCount, breakdown });
    } catch (error) {
      console.error("Erro breakdown instalações:", error);
      res.status(500).json({ message: "Erro ao gerar diagnóstico." });
    }
  }

  /**
   * Versão da fila: um texto que muda quando qualquer chamado em aberto muda
   * (aqui ou direto no MK-Auth). A tela, que fica aberta numa TV, consulta a
   * cada poucos segundos e só busca a fila inteira quando ela é outra.
   */
  private static async calcularVersaoFila(): Promise<string> {
    const [[c], [p], [k], [a], [t], [v], [w]] = await Promise.all([
      MkauthSource.query(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(CRC32(CONCAT_WS('|', s.id, COALESCE(s.assunto, ''),
                  COALESCE(s.login, ''), COALESCE(s.nome, ''), COALESCE(s.atendente, ''),
                  COALESCE(s.prioridade, ''), COALESCE(s.tecnico, 0),
                  COALESCE(s.abertura, ''), COALESCE(s.visita, '')))), 0) AS soma
           FROM sis_suporte s
          WHERE s.status = 'aberto' AND s.abertura >= '${FILA_DESDE}' AND ${CLIENTE_ATIVO}`,
      ),
      AppDataSource.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CRC32(CONCAT_WS('|', chamado_id, desde))), 0) AS soma
           FROM chamados_prioridade`,
      ),
      AppDataSource.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CRC32(CONCAT_WS('|', chamado_id, em, por))), 0) AS soma
           FROM chamados_concluidos`,
      ),
      AppDataSource.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CRC32(CONCAT_WS('|', chamado_id, em, por))), 0) AS soma
           FROM chamados_atendimento`,
      ),
      AppDataSource.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CRC32(CONCAT_WS('|', chamado_id, tecnico_id))), 0) AS soma
           FROM chamados_tecnicos`,
      ),
      AppDataSource.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CRC32(CONCAT_WS('|', chamado_id, em, por))), 0) AS soma
           FROM chamados_visualizar`,
      ),
      AppDataSource.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(CRC32(CONCAT_WS('|', id, situacao))), 0) AS soma
           FROM chamados_avisos`,
      ),
    ]);
    return [c, p, k, a, t, v, w].map((x) => `${x.n}.${x.soma}`).join("-");
  }

  /** Só a versão da fila (`{ versao }`), para a tela saber se precisa recarregar. */
  public async versaoFila(_req: Request, res: Response) {
    try {
      res.status(200).json({ versao: await Chamados.calcularVersaoFila() });
    } catch (error) {
      console.error("Erro na versão da fila de chamados:", error);
      res.status(500).json({ message: "Erro ao verificar os chamados." });
    }
  }

  /**
   * Fila de chamados em aberto do MK-Auth (abertos de 2026 em diante), na ordem de atendimento:
   * prioridade mais alta primeiro, depois a data de visita (prazo) mais cedo, depois o
   * aberto há mais tempo. `?tecnicos=3,7` filtra pelos técnicos marcados
   * (0 = sem técnico). Cada chamado traz `tecnicos`, todos os dele, com o
   * principal (o do MK-Auth, também em `tecnico`) primeiro. Devolve também a lista de técnicos para o filtro e a
   * contagem por assunto dos chamados fechados (`fechados30`): nos últimos 30
   * dias ou de `?fechados_de=` a `?fechados_ate=` (aaaa-mm-dd, os dois inclusos).
   * `urgente_desde` (só prioridade alta/crítica): quando ela foi colocada pela
   * fila (chamados_prioridade) ou, sem esse registro, a abertura do chamado.
   * Os marcados como concluídos (chamados_concluidos) vão para o fim, na ordem
   * em que foram concluídos, com `concluido_em` e `concluido_por`.
   * Os em atendimento (chamados_atendimento) vêm primeiro, com
   * `atendimento_em` e `atendimento_por`.
   * Os marcados como "precisa visualizar" (chamados_visualizar) trazem
   * `visualizar_em` e `visualizar_por`; a ordem deles não muda.
   * `pode_avisar`: o assunto tem aviso pronto de WhatsApp; `aviso` é o último mandado.
   * `enderecos`: endereço completo do cadastro do cliente (e o GPS, se houver).
   * `versao` é a mesma de `versaoFila`.
   */
  public async fila(req: Request, res: Response) {
    try {
      // Antes da lista: se algo mudar no meio, a tela vê a versão nova e recarrega.
      const versao = await Chamados.calcularVersaoFila();

      const tecnicos = String(req.query.tecnicos || "")
        .split(",")
        .map((t) => t.trim())
        .filter((t) => /^\d+$/.test(t))
        .map(Number)
        .slice(0, 100);

      // Vale o técnico principal (o do MK-Auth) ou qualquer outro do chamado.
      const comoOutro = await chamadosComOutro(tecnicos);
      const doTecnico = `(COALESCE(s.tecnico, 0) IN (?)${comoOutro.length ? " OR s.id IN (?)" : ""})`;
      const paramsDoTecnico = comoOutro.length ? [tecnicos, comoOutro] : [tecnicos];

      const fechadosDe = String(req.query.fechados_de || "");
      const fechadosAte = String(req.query.fechados_ate || "");
      const temPeriodo = !!(fechadosDe || fechadosAte);
      if (temPeriodo && !(ehData(fechadosDe) && ehData(fechadosAte) && fechadosDe <= fechadosAte)) {
        res.status(400).json({ message: "Período dos chamados fechados inválido." });
        return;
      }

      // Só chamados abertos de 2026 em diante (os mais antigos que ficaram
      // "aberto" no MK-Auth são sobra) e de clientes com cadastro ativo.
      const where = ["s.status = 'aberto'", `s.abertura >= '${FILA_DESDE}'`, CLIENTE_ATIVO];
      const params: any[] = [];
      if (tecnicos.length) {
        where.push(doTecnico);
        params.push(...paramsDoTecnico);
      }

      const chamados = await MkauthSource.query(
        `SELECT s.id, s.chamado, s.assunto, s.login, s.nome, s.atendente,
                s.prioridade, COALESCE(s.tecnico, 0) AS tecnico,
                f.nome AS tecnico_nome,
                DATE_FORMAT(s.abertura, '%Y-%m-%d %H:%i') AS abertura,
                DATE_FORMAT(s.visita, '%Y-%m-%d %H:%i') AS visita
           FROM sis_suporte s
           LEFT JOIN sis_func f ON f.id = s.tecnico
          WHERE ${where.join(" AND ")}
          ORDER BY CASE LOWER(s.prioridade)
                     WHEN 'critica' THEN 0 WHEN 'alta' THEN 1
                     WHEN 'normal' THEN 2 WHEN 'baixa' THEN 3 ELSE 2 END,
                   s.visita IS NULL, s.visita ASC,
                   s.abertura ASC, s.id ASC
          LIMIT 2000`,
        params,
      );

      // Endereço dos clientes, pelo login (sem diferenciar maiúsculas, como o MySQL).
      const chaveLogin = (login: unknown) => String(login ?? "").trim().toLowerCase();
      const logins = [...new Set(chamados.map((c: any) => c.login).filter(Boolean))];
      const cadastros: any[] = logins.length
        ? await MkauthSource.query(
            `SELECT login, endereco, numero, complemento, bairro, cidade, estado, cep, coordenadas,
                    endereco_res, numero_res, complemento_res, bairro_res, cidade_res, estado_res, cep_res
               FROM sis_cliente WHERE cli_ativado = 's' AND login IN (?)`,
            [logins],
          )
        : [];
      const enderecos = new Map(cadastros.map((c) => [chaveLogin(c.login), enderecosDoCliente(c)]));

      const urgentes = chamados.filter((c: any) => ehUrgente(c.prioridade)).map((c: any) => c.id);
      const registros: { chamado_id: number; desde: string }[] = urgentes.length
        ? await AppDataSource.query(
            `SELECT chamado_id, DATE_FORMAT(desde, '%Y-%m-%d %H:%i') AS desde
               FROM chamados_prioridade WHERE chamado_id IN (?)`,
            [urgentes],
          )
        : [];
      const desde = new Map(registros.map((x) => [Number(x.chamado_id), x.desde]));

      const marcas: { chamado_id: number; em: string; por: string }[] = chamados.length
        ? await AppDataSource.query(
            `SELECT chamado_id, DATE_FORMAT(em, '%Y-%m-%d %H:%i:%s') AS em, por
               FROM chamados_concluidos WHERE chamado_id IN (?)`,
            [chamados.map((c: any) => c.id)],
          )
        : [];
      const concluidos = new Map(marcas.map((x) => [Number(x.chamado_id), x]));
      const concluidoEm = (c: any) => concluidos.get(Number(c.id))?.em ?? "";

      const atendendo: { chamado_id: number; em: string; por: string }[] = chamados.length
        ? await AppDataSource.query(
            `SELECT chamado_id, DATE_FORMAT(em, '%Y-%m-%d %H:%i') AS em, por
               FROM chamados_atendimento WHERE chamado_id IN (?)`,
            [chamados.map((c: any) => c.id)],
          )
        : [];
      const atendimentos = new Map(atendendo.map((x) => [Number(x.chamado_id), x]));

      const aVisualizar: { chamado_id: number; em: string; por: string }[] = chamados.length
        ? await AppDataSource.query(
            `SELECT chamado_id, DATE_FORMAT(em, '%Y-%m-%d %H:%i') AS em, por
               FROM chamados_visualizar WHERE chamado_id IN (?)`,
            [chamados.map((c: any) => c.id)],
          )
        : [];
      const visualizar = new Map(aVisualizar.map((x) => [Number(x.chamado_id), x]));
      const avisos = await ultimosAvisos(chamados.map((c: any) => Number(c.id)));

      // Em atendimento, depois em espera, depois concluídos (na ordem em que
      // foram concluídos). Empate mantém a ordem de prioridade da consulta.
      const grupo = (c: any) => (concluidoEm(c) ? 2 : atendimentos.has(Number(c.id)) ? 0 : 1);
      chamados.sort(
        (a: any, b: any) => grupo(a) - grupo(b) || concluidoEm(a).localeCompare(concluidoEm(b)),
      );

      const listaTecnicos = await MkauthSource.query(
        `SELECT f.id, f.nome,
                (SELECT COUNT(*) FROM sis_suporte s
                  WHERE s.status = 'aberto' AND s.tecnico = f.id
                    AND s.abertura >= '${FILA_DESDE}' AND ${CLIENTE_ATIVO}) AS abertos
           FROM sis_func f
          ORDER BY f.nome ASC`,
      );

      // Os outros técnicos de cada chamado, que o MK-Auth não guarda.
      const outros = await outrosTecnicos();
      const abertosComOutro: { id: number; tecnico: number }[] = outros.size
        ? await MkauthSource.query(
            `SELECT s.id, s.tecnico FROM sis_suporte s
              WHERE s.status = 'aberto' AND s.abertura >= '${FILA_DESDE}' AND ${CLIENTE_ATIVO}
                AND s.id IN (?)`,
            [[...outros.keys()]],
          )
        : [];
      const abertosAMais = new Map<number, number>();
      for (const c of abertosComOutro) {
        for (const t of outros.get(Number(c.id)) ?? []) {
          if (t !== Number(c.tecnico)) abertosAMais.set(t, (abertosAMais.get(t) ?? 0) + 1);
        }
      }
      const nomes = new Map<number, string>(listaTecnicos.map((t: any) => [Number(t.id), t.nome]));

      // Opções do select de assunto (chamado novo e edição): os 200 mais usados,
      // juntando maiúsculas/minúsculas e espaços sobrando, em ordem alfabética.
      const assuntos = await MkauthSource.query(
        `SELECT MAX(UPPER(TRIM(assunto))) AS assunto FROM sis_suporte
          WHERE TRIM(assunto) <> ''
          GROUP BY UPPER(TRIM(assunto)) ORDER BY COUNT(*) DESC LIMIT 200`,
      );

      // Chamados fechados no período (padrão: 30 dias), por assunto (mesmo filtro de
      // técnicos). Sem o filtro de cadastro ativo: quem cancelou depois de o
      // chamado fechar também conta no que a equipe resolveu.
      const whereFechados = [
        "s.status = 'fechado'",
        temPeriodo
          ? "s.fechamento >= ? AND s.fechamento < DATE(?) + INTERVAL 1 DAY"
          : "s.fechamento >= CURDATE() - INTERVAL 30 DAY",
      ];
      const paramsFechados: any[] = temPeriodo ? [fechadosDe, fechadosAte] : [];
      if (tecnicos.length) {
        whereFechados.push(doTecnico);
        paramsFechados.push(...paramsDoTecnico);
      }
      const fechados30 = await MkauthSource.query(
        `SELECT COALESCE(NULLIF(TRIM(s.assunto), ''), 'SEM ASSUNTO') AS assunto,
                COUNT(*) AS total
           FROM sis_suporte s
          WHERE ${whereFechados.join(" AND ")}
          GROUP BY 1
          ORDER BY 2 DESC, 1 ASC`,
        paramsFechados,
      );

      res.status(200).json({
        versao,
        assuntos: assuntos
          .map((a: any) => String(a.assunto))
          .sort((a: string, b: string) => a.localeCompare(b, "pt-BR")),
        fechados30: fechados30.map((f: any) => ({
          assunto: String(f.assunto),
          total: Number(f.total),
        })),
        chamados: chamados.map((c: any) => ({
          ...c,
          tecnico: Number(c.tecnico) || 0,
          tecnicos: juntarTecnicos(c.tecnico, outros.get(Number(c.id))).map((t) => ({
            id: t,
            nome: nomes.get(t) ?? `#${t}`,
          })),
          enderecos: enderecos.get(chaveLogin(c.login)) ?? [],
          urgente_desde: ehUrgente(c.prioridade) ? (desde.get(Number(c.id)) ?? c.abertura) : null,
          concluido_em: concluidoEm(c).slice(0, 16) || null,
          concluido_por: concluidos.get(Number(c.id))?.por ?? null,
          atendimento_em: atendimentos.get(Number(c.id))?.em ?? null,
          atendimento_por: atendimentos.get(Number(c.id))?.por ?? null,
          visualizar_em: visualizar.get(Number(c.id))?.em ?? null,
          visualizar_por: visualizar.get(Number(c.id))?.por ?? null,
          pode_avisar: !!modeloDoAssunto(c.assunto),
          aviso: avisos.get(Number(c.id)) ?? null,
        })),
        tecnicos: listaTecnicos.map((t: any) => ({
          id: Number(t.id),
          nome: t.nome,
          abertos: Number(t.abertos) + (abertosAMais.get(Number(t.id)) ?? 0),
        })),
      });
    } catch (error) {
      console.error("Erro na fila de chamados:", error);
      res.status(500).json({ message: "Erro ao buscar os chamados." });
    }
  }

  /**
   * Muda os técnicos, a prioridade, a data de visita e/ou o assunto de um chamado em aberto, gravando direto
   * no sis_suporte do MK-Auth e registrando a atividade no sis_ativ.
   * O MK-Auth guarda um técnico só, o principal: continua o de antes, se ainda
   * estiver na lista, ou vira o primeiro dela. Os outros ficam em
   * chamados_tecnicos. Cada técnico que entra recebe o aviso no app.
   * Corpo: `{ tecnicos?: number[] (pelo menos um; `tecnico: number` vale por uma lista de um), prioridade?: "baixa" | "normal" | "alta" | "Critica",
   * visita?: "aaaa-mm-ddThh:mm", assunto?: string }`.
   */
  public async alterarFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    const b = req.body || {};
    let tecnicos: number[] | null;
    try {
      tecnicos = tecnicosDoCorpo(b);
    } catch (error: any) {
      res.status(400).json({ message: error.message });
      return;
    }
    const quePrioridade = b.prioridade !== undefined;
    const querVisita = b.visita !== undefined;
    const visita = querVisita ? dataHoraMk(b.visita) : null;
    if (querVisita && !visita) {
      res.status(400).json({ message: "Data de visita inválida." });
      return;
    }
    const querAssunto = b.assunto !== undefined;
    const assunto = querAssunto ? String(b.assunto ?? "").trim().toUpperCase() : "";
    if (querAssunto && (!assunto || assunto.length > 255)) {
      res.status(400).json({ message: assunto ? "Assunto muito longo." : "Escreva o assunto." });
      return;
    }
    if (!tecnicos && !quePrioridade && !querVisita && !querAssunto) {
      res.status(400).json({ message: "Nada para alterar." });
      return;
    }
    const prioridade = quePrioridade
      ? PRIORIDADES_MK.find((p) => p.toLowerCase() === String(b.prioridade).toLowerCase())
      : undefined;
    if (quePrioridade && !prioridade) {
      res.status(400).json({ message: "Prioridade inválida." });
      return;
    }

    try {
      const resultado = await MkauthSource.transaction(async (m) => {
        const [c] = await m.query(
          `SELECT s.id, s.chamado, s.assunto, s.prioridade, COALESCE(s.tecnico, 0) AS tecnico,
                  DATE_FORMAT(s.visita, '%Y-%m-%d %H:%i:%s') AS visita
             FROM sis_suporte s
            WHERE s.id = ? AND s.status = 'aberto' LIMIT 1 FOR UPDATE`,
          [id],
        );
        if (!c) throw new ErroDeUso("Chamado não encontrado ou já fechado.");

        const sets: string[] = [];
        const params: any[] = [];
        const mudancas: string[] = [];
        let mudouTecnicos = false;
        if (tecnicos) {
          const outros = (await outrosTecnicos([id])).get(id) ?? [];
          const antes = juntarTecnicos(c.tecnico, outros);
          const principal = tecnicos.includes(Number(c.tecnico)) ? Number(c.tecnico) : tecnicos[0];
          const funcs: { id: number; nome: string }[] = await m.query(
            `SELECT id, nome FROM sis_func WHERE id IN (?)`,
            [[...new Set([...antes, ...tecnicos])]],
          );
          const nomes = new Map(funcs.map((f) => [Number(f.id), f.nome]));
          // Quem já estava pode ter sido excluído do MK-Auth; quem entra, não.
          if (tecnicos.some((t) => !antes.includes(t) && !nomes.has(t))) {
            throw new ErroDeUso("Técnico não encontrado.");
          }
          mudouTecnicos =
            Number(c.tecnico) !== principal ||
            antes.length !== tecnicos.length ||
            tecnicos.some((t) => !antes.includes(t));
          if (mudouTecnicos) {
            const listar = (ids: number[]) => ids.map((t) => nomes.get(t) ?? `#${t}`).join(", ") || "nenhum";
            const agora = juntarTecnicos(principal, tecnicos);
            if (Number(c.tecnico) !== principal) {
              sets.push("tecnico = ?");
              params.push(principal);
            }
            await gravarOutrosTecnicos(id, agora.slice(1));
            mudancas.push(
              `${antes.length > 1 || agora.length > 1 ? "técnicos" : "técnico"} de ${listar(antes)} para ${listar(agora)}`,
            );
          }
        }
        if (prioridade && String(c.prioridade || "") !== prioridade) {
          sets.push("prioridade = ?");
          params.push(prioridade);
          mudancas.push(`prioridade de ${c.prioridade || "nenhuma"} para ${prioridade}`);
          // Entre alta e crítica a espera continua a mesma: só conta de novo se
          // o chamado tinha deixado de ser urgente.
          if (ehUrgente(prioridade) && !ehUrgente(c.prioridade)) {
            await AppDataSource.query(
              `INSERT INTO chamados_prioridade (chamado_id, desde) VALUES (?, ?)
               ON DUPLICATE KEY UPDATE desde = VALUES(desde)`,
              [id, agoraMk()],
            );
          }
        }
        if (visita && c.visita !== visita) {
          sets.push("visita = ?");
          params.push(visita);
          mudancas.push(
            `visita de ${c.visita ? dataHoraBr(c.visita) : "sem data"} para ${dataHoraBr(visita)}`,
          );
        }
        if (querAssunto && String(c.assunto || "") !== assunto) {
          sets.push("assunto = ?");
          params.push(assunto);
          mudancas.push(`assunto de ${c.assunto || "nenhum"} para ${assunto}`);
        }
        if (sets.length) {
          await m.query(`UPDATE sis_suporte SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
        }
        if (mudancas.length) {
          await registrarAtividade(m, req, `alterou o chamado ${c.chamado}: ${mudancas.join(", ")}`);
        }
        return {
          alterado: mudancas.length > 0,
          avisar: mudouTecnicos,
        };
      });
      // Notificação no celular de cada técnico que entrou no chamado.
      if (resultado.avisar) void notificacaoApp.avisarTecnicoDoChamado(id);
      res.status(200).json({ alterado: resultado.alterado });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao alterar chamado:", error);
      res.status(500).json({ message: "Erro ao alterar o chamado." });
    }
  }

  /**
   * Busca clientes ativos do MK-Auth por login (PPPoE) ou nome, para escolher
   * o cliente do novo chamado (chamado de cadastro desativado não aparece na
   * fila). Até 15 resultados.
   */
  public async buscarClienteFila(req: Request, res: Response) {
    const busca = String(req.query.busca || "").trim().slice(0, 100);
    if (busca.length < 2) {
      res.status(200).json({ clientes: [] });
      return;
    }
    try {
      const clientes = await MkauthSource.query(
        `SELECT login, nome, cli_ativado FROM sis_cliente
          WHERE cli_ativado = 's' AND (login LIKE ? OR nome LIKE ?)
          ORDER BY (login = ?) DESC, nome ASC
          LIMIT 15`,
        [`%${busca}%`, `%${busca}%`, busca],
      );
      res.status(200).json({
        clientes: clientes.map((c: any) => ({
          login: c.login,
          nome: c.nome,
          ativo: c.cli_ativado === "s",
        })),
      });
    } catch (error) {
      console.error("Erro ao buscar cliente:", error);
      res.status(500).json({ message: "Erro ao buscar clientes." });
    }
  }

  /**
   * Abre um chamado novo no MK-Auth, como o WhatsApp e os links de serviço já
   * fazem (criarChamadoMkauth): linha no sis_suporte + primeira mensagem no
   * sis_msg, e registro no sis_ativ. Corpo: `{ login, assunto, mensagem,
   * prioridade?, tecnicos?: number[] (o primeiro é o principal; ou `tecnico`, um só), visita? ("aaaa-mm-ddThh:mm"; sem ela, agora) }`.
   */
  public async criarFila(req: Request, res: Response) {
    const b = req.body || {};
    const login = String(b.login ?? "").trim();
    const assunto = String(b.assunto ?? "").trim().toUpperCase();
    const mensagem = String(b.mensagem ?? "").trim();
    const prioridade = PRIORIDADES_MK.find(
      (p) => p.toLowerCase() === String(b.prioridade ?? "normal").toLowerCase(),
    );
    // Aqui o técnico é opcional: lista vazia, 0 ou "" = sem técnico.
    const semTecnico = Array.isArray(b.tecnicos) ? !b.tecnicos.length : !b.tecnicos && !Number(b.tecnico);
    let tecnicos: number[] = [];
    let erroTecnico = "";
    try {
      if (!semTecnico) tecnicos = tecnicosDoCorpo(b) ?? [];
    } catch (error: any) {
      erroTecnico = error.message;
    }
    const visita = b.visita ? dataHoraMk(b.visita) : agoraMk();

    const erro = !login
      ? "Escolha o cliente."
      : !assunto
        ? "Escreva o assunto."
        : assunto.length > 255
          ? "Assunto muito longo."
          : !mensagem
            ? "Escreva a descrição do chamado."
            : mensagem.length > 10000
              ? "Descrição muito longa."
              : !prioridade
                ? "Prioridade inválida."
                : erroTecnico
                  ? erroTecnico
                  : !visita
                    ? "Data de visita inválida."
                    : "";
    if (erro) {
      res.status(400).json({ message: erro });
      return;
    }

    try {
      const { numero: chamado, id } = await MkauthSource.transaction(async (m) => {
        const [cli] = await m.query(
          `SELECT login, nome, email, ramal, cli_ativado FROM sis_cliente WHERE login = ? LIMIT 1`,
          [login],
        );
        if (!cli) throw new ErroDeUso("Cliente não encontrado.");
        if (cli.cli_ativado !== "s") throw new ErroDeUso("O cadastro deste cliente está desativado.");
        if (tecnicos.length) {
          const achados = await m.query(`SELECT id FROM sis_func WHERE id IN (?)`, [tecnicos]);
          if (achados.length !== tecnicos.length) throw new ErroDeUso("Técnico não encontrado.");
        }

        // Número no padrão do MK-Auth: DDMMAAHHmmss + 2 dígitos aleatórios.
        const agora = new Date();
        const base = `${dois(agora.getDate())}${dois(agora.getMonth() + 1)}${String(agora.getFullYear()).slice(2)}${dois(agora.getHours())}${dois(agora.getMinutes())}${dois(agora.getSeconds())}`;
        let numero = "";
        for (let i = 0; i < 20 && !numero; i++) {
          const tentativa = base + dois(Math.floor(Math.random() * 100));
          const [existe] = await m.query(`SELECT 1 FROM sis_suporte WHERE chamado = ? LIMIT 1`, [tentativa]);
          if (!existe) numero = tentativa;
        }
        if (!numero) throw new Error("Não achei número livre para o chamado.");

        const atendente = usuarioDe(req);
        const abertura = agoraMk(agora);
        const novo = await m.query(
          `INSERT INTO sis_suporte
             (uuid_suporte, assunto, abertura, visita, email, status, chamado, nome,
              login, atendente, ramal, prioridade, tecnico)
           VALUES (?, ?, ?, ?, ?, 'aberto', ?, ?, ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            assunto,
            abertura,
            visita,
            cli.email || "",
            numero,
            cli.nome || "",
            cli.login,
            atendente,
            cli.ramal || "",
            prioridade,
            tecnicos[0] ?? 0,
          ],
        );
        await m.query(
          `INSERT INTO sis_msg (chamado, msg, tipo, login, atendente, msg_data)
           VALUES (?, ?, 'provedor', ?, ?, ?)`,
          [numero, mensagem, cli.login, atendente, abertura],
        );
        await registrarAtividade(m, req, `abriu o chamado ${numero} (${assunto}) para ${cli.login}`);
        const id = Number(novo.insertId);
        await gravarOutrosTecnicos(id, tecnicos.slice(1));
        return { numero, id };
      });
      if (tecnicos.length) void notificacaoApp.avisarTecnicoDoChamado(id);
      res.status(201).json({ chamado });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao abrir chamado:", error);
      res.status(500).json({ message: "Erro ao abrir o chamado." });
    }
  }

  /**
   * Marca um chamado em aberto como em atendimento (topo da fila, linha azul e
   * tempo contado de novo a partir de agora) ou desfaz a marca, e aí ele volta
   * para a espera, com o tempo de antes. No MK-Auth só o log de atividades registra.
   * Corpo: `{ atendimento: boolean }`.
   */
  public async atenderFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    const atendimento = req.body?.atendimento;
    if (typeof atendimento !== "boolean") {
      res.status(400).json({ message: "Informe se o chamado está em atendimento." });
      return;
    }

    try {
      await MkauthSource.transaction(async (m) => {
        const [c] = await m.query(
          `SELECT id, chamado FROM sis_suporte
            WHERE id = ? AND status = 'aberto' LIMIT 1 FOR UPDATE`,
          [id],
        );
        if (!c) throw new ErroDeUso("Chamado não encontrado ou já fechado.");
        // Já marcado por outro PC: fica a primeira marca.
        const r = atendimento
          ? await AppDataSource.query(
              `INSERT IGNORE INTO chamados_atendimento (chamado_id, em, por) VALUES (?, ?, ?)`,
              [id, agoraMk(), usuarioDe(req)],
            )
          : await AppDataSource.query(`DELETE FROM chamados_atendimento WHERE chamado_id = ?`, [id]);
        if (!r.affectedRows) return;
        await registrarAtividade(
          m,
          req,
          atendimento
            ? `colocou o chamado ${c.chamado} em atendimento`
            : `tirou o chamado ${c.chamado} de atendimento`,
        );
      });
      res.status(200).json({ atendimento });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao marcar chamado em atendimento:", error);
      res.status(500).json({ message: "Erro ao marcar o chamado." });
    }
  }

  /**
   * Marca um chamado em aberto como "precisa visualizar" ou tira a marca. É só
   * um destaque na fila do painel, para todos: não muda a ordem nem o MK-Auth.
   * Corpo: `{ visualizar: boolean }`.
   */
  public async visualizarFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    const visualizar = req.body?.visualizar;
    if (typeof visualizar !== "boolean") {
      res.status(400).json({ message: "Informe se o chamado precisa ser visualizado." });
      return;
    }
    try {
      if (visualizar) {
        const [c] = await MkauthSource.query(
          `SELECT 1 FROM sis_suporte WHERE id = ? AND status = 'aberto' LIMIT 1`,
          [id],
        );
        if (!c) {
          res.status(400).json({ message: "Chamado não encontrado ou já fechado." });
          return;
        }
        // Já marcado por outro PC: fica a primeira marca.
        await AppDataSource.query(
          `INSERT IGNORE INTO chamados_visualizar (chamado_id, em, por) VALUES (?, ?, ?)`,
          [id, agoraMk(), usuarioDe(req)],
        );
      } else {
        await AppDataSource.query(`DELETE FROM chamados_visualizar WHERE chamado_id = ?`, [id]);
      }
      res.status(200).json({ visualizar });
    } catch (error) {
      console.error("Erro ao marcar chamado para visualizar:", error);
      res.status(500).json({ message: "Erro ao marcar o chamado." });
    }
  }

  /**
   * Marca um chamado em aberto como concluído (vai para o fim da fila, à espera
   * de ser fechado) ou o devolve para a espera. No MK-Auth ele continua aberto; só o log
   * de atividades de lá registra. Para concluir, precisa ter técnico. Corpo: `{ concluido: boolean }`.
   */
  public async concluirFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    const concluido = req.body?.concluido;
    if (typeof concluido !== "boolean") {
      res.status(400).json({ message: "Informe se o chamado está concluído." });
      return;
    }

    try {
      await marcarConcluido(id, concluido, autorDe(req));
      res.status(200).json({ concluido });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao concluir chamado:", error);
      res.status(500).json({ message: "Erro ao marcar o chamado." });
    }
  }

  /**
   * Mensagens de um chamado (sis_msg do MK-Auth), da mais antiga para a mais
   * nova. `tipo` diz quem escreveu: "provedor" ou "cliente".
   */
  public async mensagensFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    try {
      const [c] = await MkauthSource.query(
        `SELECT chamado FROM sis_suporte WHERE id = ? LIMIT 1`,
        [id],
      );
      if (!c) {
        res.status(404).json({ message: "Chamado não encontrado." });
        return;
      }
      const mensagens = await MkauthSource.query(
        `SELECT id, msg, tipo, atendente,
                DATE_FORMAT(msg_data, '%Y-%m-%d %H:%i') AS data
           FROM sis_msg WHERE chamado = ?
          ORDER BY sis_msg.msg_data ASC, id ASC`,
        [c.chamado],
      );
      res.status(200).json({ mensagens });
    } catch (error) {
      console.error("Erro ao buscar mensagens do chamado:", error);
      res.status(500).json({ message: "Erro ao buscar as mensagens." });
    }
  }

  /**
   * Responde um chamado em aberto: grava a mensagem no sis_msg como provedor,
   * em nome do usuário logado, e registra no sis_ativ. Corpo: `{ mensagem: string }`.
   */
  public async responderFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    // O sis_msg é latin1: emoji faz o INSERT falhar, então sai do texto.
    const mensagem = String(req.body?.mensagem ?? "")
      .replace(/(?![©®™])\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, "")
      .trim();
    if (!mensagem || mensagem.length > 10000) {
      res.status(400).json({ message: mensagem ? "Resposta muito longa." : "Escreva a resposta." });
      return;
    }
    try {
      await MkauthSource.transaction(async (m) => {
        const [c] = await m.query(
          `SELECT chamado, login FROM sis_suporte
            WHERE id = ? AND status = 'aberto' LIMIT 1 FOR UPDATE`,
          [id],
        );
        if (!c) throw new ErroDeUso("Chamado não encontrado ou já fechado.");
        await m.query(
          `INSERT INTO sis_msg (chamado, msg, tipo, login, atendente, msg_data)
           VALUES (?, ?, 'provedor', ?, ?, ?)`,
          [c.chamado, mensagem, c.login, usuarioDe(req), agoraMk()],
        );
        await registrarAtividade(m, req, `respondeu o chamado ${c.chamado}`);
      });
      res.status(201).json({ respondido: true });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao responder chamado:", error);
      res.status(500).json({ message: "Erro ao responder o chamado." });
    }
  }

  /**
   * Fecha um chamado em aberto: status "fechado", data de fechamento e o
   * motivo (motivo_fechar), e registra no sis_ativ. Precisa ter técnico. Corpo: `{ motivo: string }`.
   */
  public async fecharFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    const motivo = String(req.body?.motivo ?? "").trim();
    if (!motivo) {
      res.status(400).json({ message: "Escreva o motivo do fechamento." });
      return;
    }
    if (motivo.length > 5000) {
      res.status(400).json({ message: "Motivo muito longo." });
      return;
    }

    try {
      await MkauthSource.transaction(async (m) => {
        const [c] = await m.query(
          `SELECT id, chamado, tecnico FROM sis_suporte
            WHERE id = ? AND status = 'aberto' LIMIT 1 FOR UPDATE`,
          [id],
        );
        if (!c) throw new ErroDeUso("Chamado não encontrado ou já fechado.");
        if (!(Number(c.tecnico) > 0)) {
          throw new ErroDeUso("Escolha o técnico antes de fechar o chamado.");
        }
        await m.query(
          `UPDATE sis_suporte
              SET status = 'fechado', fechamento = ?, motivo_fechar = ?
            WHERE id = ?`,
          [agoraMk(), motivo, id],
        );
        await registrarAtividade(m, req, `fechou o chamado ${c.chamado}`);
        // Se reabrirem no MK-Auth, ele volta para a fila sem as marcas.
        await AppDataSource.query(`DELETE FROM chamados_concluidos WHERE chamado_id = ?`, [id]);
        await AppDataSource.query(`DELETE FROM chamados_atendimento WHERE chamado_id = ?`, [id]);
        await AppDataSource.query(`DELETE FROM chamados_visualizar WHERE chamado_id = ?`, [id]);
      });
      // Some do app do técnico sem esperar a próxima passada da vigia.
      void notificacaoApp.vigiarMkauth();
      res.status(200).json({ fechado: true });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao fechar chamado:", error);
      res.status(500).json({ message: "Erro ao fechar o chamado." });
    }
  }

  /** O que vai no aviso de um chamado em aberto. Lança ErroDeUso se não dá para avisar. */
  private static async montarAviso(id: number) {
    const [c] = await MkauthSource.query(
      `SELECT id, chamado, assunto, login, nome, DATE_FORMAT(abertura, '%d/%m/%Y') AS abertura
         FROM sis_suporte WHERE id = ? AND status = 'aberto' LIMIT 1`,
      [id],
    );
    if (!c) throw new ErroDeUso("Chamado não encontrado ou já fechado.");
    const modelo = modeloDoAssunto(c.assunto);
    if (!modelo?.corpo) throw new ErroDeUso("Este assunto não tem aviso pronto de WhatsApp.");
    // Pelo login: é o cadastro do titular que recebe, não um número digitado.
    const [cliente] = await MkauthSource.query(
      `SELECT nome, celular, fone FROM sis_cliente WHERE login = ?
        ORDER BY cli_ativado = 's' DESC LIMIT 1`,
      [c.login],
    );
    const numero = numeroWhatsapp(cliente?.celular, cliente?.fone);
    if (!numero) throw new ErroDeUso("O cliente não tem celular válido no cadastro.");
    const dados: Record<string, unknown> = {
      nome: cliente?.nome || c.nome,
      login: c.login,
      chamado: c.chamado,
      abertura: c.abertura,
    };
    const valores = modelo.parametros.map((p) =>
      limparVariavel(p.replace(/\{(\w+)\}/g, (_o, k) => String(dados[k] ?? "")), "-"),
    );
    return {
      chamado: String(c.chamado),
      modelo: modelo.nome,
      numero,
      valores,
      texto: montarTexto(modelo.corpo, valores),
    };
  }

  /** Prévia do aviso por WhatsApp: `{ texto, numero, modelo, ultimo }`. */
  public async previaAvisoFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    try {
      const { texto, numero, modelo } = await Chamados.montarAviso(id);
      const ultimo = (await ultimosAvisos([id])).get(id) ?? null;
      res.status(200).json({ texto, numero, modelo, ultimo });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro na prévia do aviso:", error);
      res.status(500).json({ message: "Erro ao montar o aviso." });
    }
  }

  /**
   * Manda ao cliente o aviso por WhatsApp do assunto do chamado e registra em
   * chamados_avisos e no sis_ativ. Corpo: `{ reenviar?: boolean }`, obrigatório
   * se o cliente já foi avisado (menos quando o último envio falhou).
   */
  public async avisarFila(req: Request, res: Response) {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ message: "Chamado inválido." });
      return;
    }
    try {
      const aviso = await Chamados.montarAviso(id);
      const ultimo = (await ultimosAvisos([id])).get(id);
      if (ultimo && ultimo.situacao !== "falhou" && req.body?.reenviar !== true) {
        res.status(409).json({ message: `O cliente já foi avisado por ${ultimo.por}.` });
        return;
      }
      try {
        await enviarComRegistro(
          {
            chamado_id: id,
            modelo: aviso.modelo,
            numero: aviso.numero,
            texto: aviso.texto,
            por: usuarioDe(req),
          },
          () => Whatsapp.MensagemTemplate(aviso.numero, aviso.modelo, "pt_BR", aviso.valores),
        );
      } catch (error: any) {
        console.error("Erro ao mandar o aviso do chamado:", erroDaMeta(error));
        res.status(502).json({ message: `O aviso não foi enviado: ${erroDaMeta(error)}` });
        return;
      }
      // A mensagem já saiu: falha no log do MK-Auth não vira erro.
      await registrarAtividade(
        MkauthSource.manager,
        req,
        `avisou o cliente do chamado ${aviso.chamado} pelo WhatsApp (${aviso.numero})`,
      ).catch((e) => console.error("Erro ao registrar o aviso no MK-Auth:", e));
      res.status(201).json({ enviado: true });
    } catch (error) {
      if (error instanceof ErroDeUso) {
        res.status(400).json({ message: error.message });
        return;
      }
      console.error("Erro ao avisar o cliente do chamado:", error);
      res.status(500).json({ message: "Erro ao avisar o cliente." });
    }
  }
}

export default new Chamados();
