import { DataSource } from "typeorm";
import { iniciarComRetentativa } from "./iniciarComRetentativa";
import dotenv from "dotenv";
import path from "path";
import { User } from "../entities/User";
import { Feedback } from "../entities/NotaColaboradores";
import { NFSE } from "../entities/NFSE";
import { PrefeituraUser } from "../entities/PrefeituraUser";
import { DDDOS_MonitoringEntities } from "../entities/DDDOS_Monitoring";
import { NFCom } from "../entities/NFCom";
import { Jobs } from "../entities/Jobs";
import { Employee } from "../entities/Employee";
import { TimeRecord } from "../entities/TimeRecord";
import { DailyOvertime } from "../entities/DailyOvertime";
import { MonthlyReportSignature } from "../entities/MonthlyReportSignature";
import { NFE } from "../entities/NFE";
import { LicencaEntity } from "../entities/LicencaEntities";
import { SolicitacaoServico } from "../entities/SolicitacaoServico";
import { ChamadoFichaTecnica } from "../entities/ChamadoFichaTecnica";
import { PhoneLocation } from "../entities/PhoneLocation";
import { TotemPixSolicitacao } from "../entities/TotemPixSolicitacao";
import { StreamingAssinante } from "../entities/StreamingAssinante";
import { DeclaracaoQuitacao } from "../entities/DeclaracaoQuitacao";
import { FileShare } from "../entities/FileShare";
import { ServiceLink } from "../entities/ServiceLink";
import { StreamingTeste } from "../entities/StreamingTeste";
import { StreamingConvite } from "../entities/StreamingConvite";
import { ClienteWatchTv } from "../entities/ClienteWatchTv";
import { PixAutomaticoCobranca } from "../entities/PixAutomaticoCobranca";
import { PixAutomaticoNotificacao } from "../entities/PixAutomaticoNotificacao";
import { LicencaMensalidade } from "../entities/LicencaMensalidade";
import { LicencaMensalidadeConfig } from "../entities/LicencaMensalidadeConfig";
import { ServidorAcesso } from "../entities/ServidorAcesso";
import { PowerDnsConfig } from "../entities/PowerDnsConfig";
import { ClientMonitor } from "../entities/ClientMonitor";
import { ClientMonitorEvent } from "../entities/ClientMonitorEvent";
import { TvWipConta } from "../entities/TvWipConta";
import { TvWipPacote } from "../entities/TvWipPacote";
import { TvWipPacoteCanal } from "../entities/TvWipPacoteCanal";
import { TvWipContaPacote } from "../entities/TvWipContaPacote";
import { TvWipContaCanal } from "../entities/TvWipContaCanal";
import { TvWipNotificacao } from "../entities/TvWipNotificacao";
import { TvWipCanalClassificacao } from "../entities/TvWipCanalClassificacao";
import { CodefPlanoConta } from "../entities/CodefPlanoConta";
import { CodefCompetencia } from "../entities/CodefCompetencia";
import { CodefFornecedor } from "../entities/CodefFornecedor";
import { AuditLog } from "../entities/AuditLog";
import { MensalidadeNota } from "../entities/MensalidadeNota";
import { MensalidadeBolix } from "../entities/MensalidadeBolix";
import { MensalidadeConfig } from "../entities/MensalidadeConfig";
import { MensalidadeEmailEnvio } from "../entities/MensalidadeEmailEnvio";
import { MensalidadeCliente } from "../entities/MensalidadeCliente";
import { MensalidadeTituloCriado } from "../entities/MensalidadeTituloCriado";
import { MonitorRedeHost } from "../entities/MonitorRedeHost";
import { MonitorRedeEvento } from "../entities/MonitorRedeEvento";
import { MonitorRedeConfig } from "../entities/MonitorRedeConfig";
import { XadrezPartida } from "../entities/XadrezPartida";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const AppDataSource = new DataSource({
  type: "mysql",
  host: process.env.DATABASE_HOST,

  port: 3306,
  username: process.env.DATABASE_USERNAME,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE,
  entities: [
    User,
    Feedback,
    NFSE,
    PrefeituraUser,
    DDDOS_MonitoringEntities,
    NFCom,
    Jobs,
    Employee,
    TimeRecord,
    DailyOvertime,
    MonthlyReportSignature,
    NFE,
    LicencaEntity,
    SolicitacaoServico,
    ChamadoFichaTecnica,
    PhoneLocation,
    TotemPixSolicitacao,
    StreamingAssinante,
    DeclaracaoQuitacao,
    FileShare,
    ClientMonitor,
    ClientMonitorEvent,
    TvWipConta,
    TvWipPacote,
    TvWipPacoteCanal,
    TvWipContaPacote,
    TvWipContaCanal,
    TvWipNotificacao,
    TvWipCanalClassificacao,
    CodefPlanoConta,
    CodefCompetencia,
    CodefFornecedor,
    ServidorAcesso,
    ServiceLink,
    PixAutomaticoCobranca,
    PixAutomaticoNotificacao,
    LicencaMensalidade,
    LicencaMensalidadeConfig,
    PowerDnsConfig,
    StreamingTeste,
    StreamingConvite,
    ClienteWatchTv,
    AuditLog,
    MensalidadeNota,
    MensalidadeBolix,
    MensalidadeConfig,
    MensalidadeEmailEnvio,
    MensalidadeCliente,
    MensalidadeTituloCriado,
    MonitorRedeHost,
    MonitorRedeEvento,
    MonitorRedeConfig,
    XadrezPartida,
  ],
  migrations: [
    path.join(__dirname, "../migration/*.{ts,js}").replace(/\\/g, "/"),
  ],
});

iniciarComRetentativa(AppDataSource, "Data Source")
  .then(async () => {
    console.log("Data Source has been initialized!");

    // A entidade NFSE já lê "id_fatura". Se o deploy subir antes de rodarem a
    // migração, toda consulta à tabela falharia; aqui a coluna é criada na
    // hora, do mesmo jeito que a migração 1785800000000 faz.
    try {
      const colunas = (await AppDataSource.query(
        "SHOW COLUMNS FROM `nfse` LIKE 'id_fatura'",
      )) as unknown[];
      if (colunas.length === 0) {
        await AppDataSource.query(
          "ALTER TABLE `nfse` ADD COLUMN `id_fatura` INT NULL, ADD INDEX `idx_nfse_id_fatura` (`id_fatura`)",
        );
        console.log("🧱 Coluna nfse.id_fatura criada.");
      }
    } catch (err: any) {
      console.error("Erro ao garantir nfse.id_fatura:", err?.message || err);
    }

    // Cleanup stale jobs
    const jobsRepo = AppDataSource.getRepository(Jobs);
    const result = await jobsRepo
      .createQueryBuilder()
      .update(Jobs)
      .set({
        status: "interrompido",
        description: () =>
          "CONCAT(description, ' [Interrompido por reinicialização]')",
      })
      .where("status = :status", { status: "processando" })
      .execute();

    if (result.affected && result.affected > 0) {
      console.log(
        `🧹 Limpeza de Jobs: ${result.affected} jobs 'processando' foram marcados como 'interrompido'.`,
      );
    }
  })
  .catch((err) => {
    console.error("Error during Data Source initialization", err);
  });

export default AppDataSource;
