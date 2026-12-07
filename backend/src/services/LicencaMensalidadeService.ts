import EfiPay from "sdk-node-apis-efi";
import crypto from "crypto";
import path from "path";
import dotenv from "dotenv";

import LocalDataSource from "../database/DataSource";
import { LicencaEntity } from "../entities/LicencaEntities";
import { LicencaMensalidade } from "../entities/LicencaMensalidade";
import { LicencaMensalidadeConfig } from "../entities/LicencaMensalidadeConfig";
import nfseController from "../controller/NFSE";
import { NFSE } from "../entities/NFSE";
import { In, IsNull, Not } from "typeorm";

dotenv.config();

const isSandbox = process.env.SERVIDOR_HOMOLOGACAO === "true";

const options = {
  sandbox: isSandbox,
  client_id: isSandbox
    ? process.env.CLIENT_ID_HOMOLOGACAO!
    : process.env.CLIENT_ID!,
  client_secret: isSandbox
    ? process.env.CLIENT_SECRET_HOMOLOGACAO!
    : process.env.CLIENT_SECRET!,
  certificate: isSandbox
    ? path.resolve("src", "files", process.env.CERTIFICATE_SANDBOX!)
    : path.resolve("dist", "files", process.env.CERTIFICATE_PROD!),
  validateMtls: false,
};

/**
 * Marca que identifica, no próprio Pix, que a cobrança é de licença.
 *
 * O webhook do Pix é um só para a chave inteira, e ele baixa mensalidade de
 * internet quando encontra o par "ID"/"VALOR" nas informações adicionais. A
 * cobrança de licença não leva esse par: leva esta marca, e o webhook desvia
 * para cá antes de tocar no MKAuth.
 */
export const INFO_LICENCA = "LICENCA";

export interface ResumoGeracaoMensalidades {
  competencia: string;
  softwares: number;
  criadas: number;
  jaExistiam: number;
  semConfiguracao: string[];
}

/** Competência (AAAA-MM) de uma data. */
function competenciaDe(data = new Date()): string {
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  return `${data.getFullYear()}-${mes}`;
}

/** Data de vencimento da competência, respeitando meses mais curtos. */
function vencimentoDaCompetencia(competencia: string, dia: number): string {
  const [ano, mes] = competencia.split("-").map(Number);
  const ultimoDia = new Date(ano, mes, 0).getDate();
  const diaFinal = Math.min(Math.max(Number(dia) || 1, 1), ultimoDia);
  return `${ano}-${String(mes).padStart(2, "0")}-${String(diaFinal).padStart(2, "0")}`;
}

const NOMES_MESES = [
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

/** "2026-12" -> "Dezembro/2026". */
function mesPorExtenso(competencia: string): string {
  const [ano, mes] = competencia.split("-").map(Number);
  const nome = NOMES_MESES[(mes || 0) - 1];
  return nome ? `${nome}/${ano}` : competencia;
}

/** Competência `meses` à frente de outra (AAAA-MM). */
function somarMeses(competencia: string, meses: number): string {
  const [ano, mes] = competencia.split("-").map(Number);
  return competenciaDe(new Date(ano, mes - 1 + meses, 1));
}

/** Quantos meses a competência está à frente do mês atual (0 se não está). */
function mesesAFrente(competencia: string): number {
  const [ano, mes] = competencia.split("-").map(Number);
  const hoje = new Date();
  const diferenca =
    (ano - hoje.getFullYear()) * 12 + (mes - 1 - hoje.getMonth());
  return Math.max(0, diferenca || 0);
}

/** Prazo de validade do Pix da competência atual, em meses. */
const MESES_VALIDADE_PIX = 6;

/**
 * Validade do Pix em segundos (o `calendario.expiracao` da Efí).
 *
 * Conta a partir do dia em que o Pix é gerado: 6 meses para a competência
 * atual, e um mês a mais para cada mês à frente (o do mês que vem vale 7,
 * o do outro 8...). Assim o Pix gerado adiantado não expira antes do
 * vencimento dele.
 */
function expiracaoPixSegundos(competencia: string, agora = new Date()) {
  const meses = MESES_VALIDADE_PIX + mesesAFrente(competencia);
  const expira = new Date(agora);
  const dia = expira.getDate();
  expira.setDate(1);
  expira.setMonth(expira.getMonth() + meses);
  const ultimoDia = new Date(
    expira.getFullYear(),
    expira.getMonth() + 1,
    0,
  ).getDate();
  expira.setDate(Math.min(dia, ultimoDia));
  return Math.floor((expira.getTime() - agora.getTime()) / 1000);
}

/** Limite de meses que dá para adiantar de uma vez. */
const MAX_MESES_ADIANTADOS = 12;

export interface ResumoProximosMeses {
  competencias: string[];
  criadas: number;
  jaExistiam: number;
  pixGerados: number;
  pixJaExistiam: number;
  semConfiguracao: string[];
  erros: string[];
}

/**
 * Mensalidades das licenças de software.
 *
 * Tudo aqui é separado do MKAuth de propósito: mensalidade de internet é do
 * MKAuth, mensalidade de licença é deste sistema. O único ponto de contato é o
 * webhook do Pix, e ele decide pelo lado certo olhando a marca da cobrança.
 */
class LicencaMensalidadeService {
  private licencaRepo = LocalDataSource.getRepository(LicencaEntity);
  private mensalidadeRepo = LocalDataSource.getRepository(LicencaMensalidade);
  private configRepo = LocalDataSource.getRepository(LicencaMensalidadeConfig);

  // ---------------------------------------------------------------------
  // Configuração por software
  // ---------------------------------------------------------------------

  /** Configurações salvas, junto dos softwares que ainda não têm regra. */
  async listarConfiguracoes() {
    const configs = await this.configRepo.find({ order: { software: "ASC" } });

    const softwaresEmUso: { software: string; total: string }[] =
      await this.licencaRepo
        .createQueryBuilder("l")
        .select("l.software", "software")
        .addSelect("COUNT(*)", "total")
        .where("l.software IS NOT NULL AND l.software <> ''")
        .groupBy("l.software")
        .getRawMany();

    const configurados = new Set(configs.map((c) => c.software));

    return {
      configuracoes: configs,
      softwaresSemConfiguracao: softwaresEmUso
        .filter((s) => !configurados.has(s.software))
        .map((s) => ({ software: s.software, licencas: Number(s.total) })),
    };
  }

  /** Cria ou atualiza a regra de um software. */
  async salvarConfiguracao(dados: {
    software: string;
    diaVencimento: number;
    gerarTodoMes: boolean;
    valor: number | string;
    ativo?: boolean;
    observacao?: string | null;
  }) {
    const software = String(dados.software || "").trim();
    if (!software) throw new Error("Informe o software.");

    const dia = Number(dados.diaVencimento);
    if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
      throw new Error("O dia do vencimento precisa ser entre 1 e 31.");
    }

    const valor = Number(String(dados.valor).replace(",", "."));
    if (!Number.isFinite(valor) || valor < 0) {
      throw new Error("Valor da mensalidade inválido.");
    }

    let config = await this.configRepo.findOne({ where: { software } });
    if (!config) config = this.configRepo.create({ software });

    config.diaVencimento = dia;
    config.gerarTodoMes = !!dados.gerarTodoMes;
    config.valor = valor.toFixed(2);
    config.ativo = dados.ativo === undefined ? true : !!dados.ativo;
    config.observacao = dados.observacao ?? null;

    return this.configRepo.save(config);
  }

  async removerConfiguracao(id: number) {
    await this.configRepo.delete(id);
  }

  // ---------------------------------------------------------------------
  // Geração das mensalidades
  // ---------------------------------------------------------------------

  /**
   * Gera as mensalidades do mês para cada licença ativa cujo software tem
   * regra com "gerar todo mês".
   *
   * Pode rodar quantas vezes quiser: a mensalidade é única por licença e
   * competência, então repetir não duplica. Com `licencaId`, gera só para
   * aquela licença.
   */
  async gerarMensalidades(
    competencia = competenciaDe(),
    licencaId?: number,
  ): Promise<ResumoGeracaoMensalidades> {
    const resumo: ResumoGeracaoMensalidades = {
      competencia,
      softwares: 0,
      criadas: 0,
      jaExistiam: 0,
      semConfiguracao: [],
    };

    let configs: LicencaMensalidadeConfig[] = [];
    try {
      configs = await this.configRepo.find({
        where: { ativo: true, gerarTodoMes: true },
      });
    } catch (erro: any) {
      // Tabela ainda não criada: avisa em uma linha em vez de derrubar o boot.
      if (erro?.code === "ER_NO_SUCH_TABLE" || erro?.errno === 1146) {
        console.warn(
          "⚠️ Mensalidades de licença: tabelas ainda não existem. Rode 'npm run migration:run'.",
        );
        return resumo;
      }
      throw erro;
    }
    resumo.softwares = configs.length;

    for (const config of configs) {
      const licencas = await this.licencaRepo.find({
        where: {
          software: config.software,
          status: "ativo",
          ...(licencaId ? { id: licencaId } : {}),
        },
      });

      const vencimento = vencimentoDaCompetencia(
        competencia,
        config.diaVencimento,
      );

      for (const licenca of licencas) {
        const existente = await this.mensalidadeRepo.findOne({
          where: { licencaId: licenca.id, competencia, avulsa: false },
        });
        if (existente) {
          resumo.jaExistiam++;
          continue;
        }

        const mensalidade = this.mensalidadeRepo.create({
          licencaId: licenca.id,
          software: licenca.software,
          clienteNome: licenca.cliente_nome,
          competencia,
          vencimento,
          valor: config.valor,
          status: "aberta",
        });
        await this.mensalidadeRepo.save(mensalidade);
        resumo.criadas++;
      }
    }

    // Softwares com licença ativa e sem regra nenhuma: ficam de fora, e é bom
    // isso aparecer na tela em vez de sumir em silêncio.
    const { softwaresSemConfiguracao } = await this.listarConfiguracoes();
    resumo.semConfiguracao = softwaresSemConfiguracao.map((s) => s.software);

    console.log("📋 Mensalidades de licença:", resumo);
    return resumo;
  }

  /**
   * Adianta as mensalidades: gera as do mês atual e dos seguintes (até
   * `meses` competências) e já cria o Pix de cada uma que ainda não tem.
   *
   * O Pix de cada mês sai com validade de 6 meses mais um por mês à frente
   * (ver `expiracaoPixSegundos`). Pode rodar de novo: mensalidade e Pix que
   * já existem não são duplicados. Com `licencaId`, só daquela licença.
   */
  async gerarProximosMeses(dados: {
    meses: number | string;
    licencaId?: number | string | null;
  }): Promise<ResumoProximosMeses> {
    const meses = Number(dados.meses);
    if (!Number.isInteger(meses) || meses < 1 || meses > MAX_MESES_ADIANTADOS)
      throw new Error(
        `Informe de 1 a ${MAX_MESES_ADIANTADOS} meses para gerar.`,
      );

    const licencaId = dados.licencaId ? Number(dados.licencaId) : undefined;
    if (licencaId !== undefined) {
      const licenca = await this.licencaRepo.findOne({
        where: { id: licencaId },
      });
      if (!licenca) throw new Error("Licença não encontrada.");
      if (licenca.status !== "ativo")
        throw new Error("Só dá para adiantar mensalidade de licença ativa.");
    }

    const atual = competenciaDe();
    const competencias = Array.from({ length: meses }, (_, i) =>
      somarMeses(atual, i),
    );

    const resumo: ResumoProximosMeses = {
      competencias,
      criadas: 0,
      jaExistiam: 0,
      pixGerados: 0,
      pixJaExistiam: 0,
      semConfiguracao: [],
      erros: [],
    };

    for (const competencia of competencias) {
      const geracao = await this.gerarMensalidades(competencia, licencaId);
      resumo.criadas += geracao.criadas;
      resumo.jaExistiam += geracao.jaExistiam;
      resumo.semConfiguracao = geracao.semConfiguracao;
    }

    const mensalidades = await this.mensalidadeRepo.find({
      where: {
        competencia: In(competencias),
        avulsa: false,
        status: "aberta",
        ...(licencaId ? { licencaId } : {}),
      },
      order: { competencia: "ASC", id: "ASC" },
    });

    for (const mensalidade of mensalidades) {
      if (mensalidade.txid) {
        resumo.pixJaExistiam++;
        continue;
      }
      try {
        await this.gerarPix(mensalidade.id);
        resumo.pixGerados++;
      } catch (erro: any) {
        resumo.erros.push(
          `${mensalidade.clienteNome ?? mensalidade.licencaId} (${mensalidade.competencia}): ${erro?.mensagem || erro?.message || erro}`,
        );
      }
    }

    console.log("📋 Mensalidades de licença adiantadas:", resumo);
    return resumo;
  }

  /**
   * Cobrança avulsa de uma licença, criada na mão.
   *
   * Serve para cliente sem regra de software, licença que entrou no meio do
   * mês, valor diferente do configurado ou cobrança extra. Fica marcada como
   * avulsa: convive com a mensalidade do mês e não conta para a geração dela.
   */
  async criarAvulsa(dados: {
    licencaId: number | string;
    competencia?: string;
    vencimento?: string;
    valor?: number | string;
    observacao?: string | null;
  }) {
    const licenca = await this.licencaRepo.findOne({
      where: { id: Number(dados.licencaId) },
    });
    if (!licenca) throw new Error("Selecione a licença do cliente.");

    const competencia = String(dados.competencia || competenciaDe()).trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia))
      throw new Error("Competência inválida (use AAAA-MM).");

    const config = licenca.software
      ? await this.configRepo.findOne({ where: { software: licenca.software } })
      : null;

    let vencimento = String(dados.vencimento || "").slice(0, 10);
    if (!vencimento) {
      vencimento = vencimentoDaCompetencia(
        competencia,
        config?.diaVencimento ?? 10,
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento))
      throw new Error("Data de vencimento inválida.");

    const valorInformado =
      dados.valor === undefined || dados.valor === ""
        ? config?.valor
        : dados.valor;
    const valor = Number(String(valorInformado ?? "").replace(",", "."));
    if (!Number.isFinite(valor) || valor <= 0)
      throw new Error("Informe o valor da cobrança.");

    const mensalidade = this.mensalidadeRepo.create({
      licencaId: licenca.id,
      software: licenca.software,
      clienteNome: licenca.cliente_nome,
      competencia,
      avulsa: true,
      vencimento,
      valor: valor.toFixed(2),
      status: "aberta",
      observacao: dados.observacao?.trim() || null,
    });
    return this.mensalidadeRepo.save(mensalidade);
  }

  /** Mensalidades com filtro opcional de competência, status e software. */
  async listarMensalidades(filtros: {
    competencia?: string;
    status?: string;
    software?: string;
    licencaId?: number;
  }) {
    const query = this.mensalidadeRepo
      .createQueryBuilder("m")
      .orderBy("m.vencimento", "DESC")
      .addOrderBy("m.id", "DESC");

    if (filtros.competencia)
      query.andWhere("m.competencia = :competencia", {
        competencia: filtros.competencia,
      });
    if (filtros.status && filtros.status !== "todos")
      query.andWhere("m.status = :status", { status: filtros.status });
    if (filtros.software)
      query.andWhere("m.software = :software", { software: filtros.software });
    if (filtros.licencaId)
      query.andWhere("m.licenca_id = :licencaId", {
        licencaId: filtros.licencaId,
      });

    const mensalidades = await query.getMany();
    await this.sincronizarCancelamentos(mensalidades);
    return mensalidades;
  }

  // ---------------------------------------------------------------------
  // Pix
  // ---------------------------------------------------------------------

  /**
   * Cobrança Pix de uma mensalidade de licença.
   *
   * Vai sem o par "ID"/"VALOR" nas informações adicionais — é justamente esse
   * par que o webhook usa para baixar mensalidade de internet no MKAuth.
   *
   * Validade: 6 meses a partir de hoje para a competência atual (ou passada),
   * mais um mês para cada mês que a competência estiver à frente.
   */
  async gerarPix(mensalidadeId: number) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: mensalidadeId },
    });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");
    if (mensalidade.status === "paga")
      throw new Error("Esta mensalidade já está paga.");

    const efipay = new EfiPay(options);
    const loc = await efipay.pixCreateLocation([], { tipoCob: "cob" });
    const qr = await efipay.pixGenerateQRCode({ id: loc.id });

    const params = { txid: crypto.randomBytes(16).toString("hex") };
    const body = {
      calendario: {
        expiracao: expiracaoPixSegundos(mensalidade.competencia),
      },
      chave: String(process.env.CHAVE_PIX),
      valor: { original: Number(mensalidade.valor).toFixed(2) },
      solicitacaoPagador:
        `Licenca ${mensalidade.software ?? ""} ${mensalidade.competencia}`.trim(),
      infoAdicionais: [
        { nome: INFO_LICENCA, valor: String(mensalidade.id) },
        // Aparece na página de pagamento: o cliente vê qual mês está pagando.
        {
          nome: "REFERENTE",
          valor:
            mesPorExtenso(mensalidade.competencia) +
            (mensalidade.avulsa ? " (avulsa)" : ""),
        },
        { nome: "QR", valor: String(qr.linkVisualizacao) },
      ],
      loc: { id: loc.id },
    };

    await efipay.pixCreateCharge(params, body);

    mensalidade.txid = params.txid;
    mensalidade.pixCopiaCola = qr.qrcode ?? null;
    mensalidade.pixLink = qr.linkVisualizacao ?? null;
    await this.mensalidadeRepo.save(mensalidade);

    return mensalidade;
  }

  /**
   * Troca o valor de uma mensalidade em aberto.
   *
   * Se já houver Pix, a cobrança na Efí é alterada junto (PATCH na cob): o QR
   * e o link continuam os mesmos, porque o valor é lido da location na hora
   * do pagamento. Se a cobrança não aceitar a alteração (expirada, por
   * exemplo), um Pix novo é gerado com o valor certo.
   */
  async alterarValor(mensalidadeId: number, valorInformado: string | number) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: mensalidadeId },
    });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");
    if (mensalidade.status !== "aberta")
      throw new Error("Só dá para alterar o valor de mensalidade em aberto.");

    const valor = Number(String(valorInformado ?? "").replace(",", "."));
    if (!Number.isFinite(valor) || valor <= 0)
      throw new Error("Informe um valor maior que zero.");

    mensalidade.valor = valor.toFixed(2);
    await this.mensalidadeRepo.save(mensalidade);

    if (!mensalidade.txid) return mensalidade;

    try {
      const efipay = new EfiPay(options);
      await efipay.pixUpdateCharge(
        { txid: mensalidade.txid },
        { valor: { original: mensalidade.valor } },
      );
      return mensalidade;
    } catch (erro: any) {
      console.warn(
        `⚠️ Licença: cobrança ${mensalidade.txid} não aceitou o valor novo, gerando outro Pix.`,
        erro?.mensagem || erro?.message || erro,
      );
      return this.gerarPix(mensalidade.id);
    }
  }

  /** Mensalidades em aberto com vencimento já passado, para o sino. */
  async vencidas() {
    const hoje = new Date();
    const hojeTexto = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
    return this.mensalidadeRepo
      .createQueryBuilder("m")
      .where("m.status = 'aberta'")
      .andWhere("m.vencimento < :hoje", { hoje: hojeTexto })
      .orderBy("m.vencimento", "ASC")
      .take(50)
      .getMany();
  }

  /**
   * Baixa vinda do webhook do Pix. Recebe o id da mensalidade que estava na
   * marca da cobrança, então não há como confundir com fatura de internet.
   */
  async baixarPorPix(dados: {
    mensalidadeId: number;
    txid?: string;
    valorPago?: string | number;
    endToEndId?: string;
    horario?: Date;
  }) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: Number(dados.mensalidadeId) },
    });
    if (!mensalidade) return null;

    // Pix repetido não mexe em nada que já foi baixado.
    if (mensalidade.status === "paga") return mensalidade;

    mensalidade.status = "paga";
    mensalidade.formaPagamento = "pix";
    mensalidade.valorPago =
      dados.valorPago !== undefined
        ? Number(String(dados.valorPago).replace(",", ".")).toFixed(2)
        : mensalidade.valor;
    mensalidade.pagoEm = dados.horario ?? new Date();
    mensalidade.endToEndId = dados.endToEndId ?? mensalidade.endToEndId;
    if (dados.txid) mensalidade.txid = dados.txid;

    await this.mensalidadeRepo.save(mensalidade);
    console.log(
      `✅ Licença: mensalidade ${mensalidade.id} (${mensalidade.software}) baixada por Pix.`,
    );
    return mensalidade;
  }

  /**
   * NFS-e da mensalidade, emitida na mão.
   *
   * Licenciamento de uso de software é serviço (item 01.05 da LC 116/2003),
   * então é NFS-e e não NF-e. O tomador vem da própria licença, porque esse
   * cliente não existe no MKAuth.
   */
  async emitirNfse(
    mensalidadeId: number,
    dados: {
      password: string;
      ambiente: string;
      ultimoRps: string | number;
      aliquota?: string | number;
      servico?: string;
      descricao?: string;
    },
  ) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: mensalidadeId },
    });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");
    if (mensalidade.nfseNumero)
      throw new Error(
        `Esta mensalidade já tem a NFS-e ${mensalidade.nfseNumero}.`,
      );

    const licenca = await this.licencaRepo.findOne({
      where: { id: mensalidade.licencaId },
    });
    if (!licenca) throw new Error("Licença não encontrada.");

    const faltando: string[] = [];
    if (!licenca.documento) faltando.push("CPF/CNPJ");
    if (!licenca.endereco) faltando.push("endereço");
    if (!licenca.bairro) faltando.push("bairro");
    if (!licenca.cep) faltando.push("CEP");
    if (!licenca.cidade && !licenca.codigo_municipio) faltando.push("cidade");
    if (faltando.length) {
      throw new Error(
        `Complete os dados fiscais da licença antes de emitir: ${faltando.join(", ")}.`,
      );
    }

    // O RPS é digitado: informa-se o último usado e a nota sai com o seguinte.
    const ultimo = String(dados.ultimoRps ?? "").trim();
    if (!/^\d+$/.test(ultimo))
      throw new Error("Informe o último número de RPS usado.");
    const numeroRps = Number(ultimo) + 1;

    const resultado = await nfseController.emitirNfseParaTomador({
      referencia: `LICENCA-${licenca.id}`,
      valor: Number(mensalidade.valor),
      // 010501: licenciamento ou cessão de direito de uso de software.
      servico: dados.servico || "010501",
      descricao:
        dados.descricao ||
        `Licenciamento de uso do software ${mensalidade.software ?? ""} - competencia ${mensalidade.competencia}`,
      password: dados.password,
      ambiente: dados.ambiente || "homologacao",
      aliquota: String(dados.aliquota ?? "5.0000"),
      numeroRps,
      tomador: {
        cpfCnpj: licenca.documento!,
        nome: licenca.razao_social || licenca.cliente_nome,
        logradouro: licenca.endereco,
        numero: licenca.numero,
        complemento: licenca.complemento,
        bairro: licenca.bairro,
        codigoMunicipio: licenca.codigo_municipio,
        cidade: licenca.cidade,
        uf: licenca.uf,
        cep: licenca.cep,
        telefone: licenca.telefone,
        email: licenca.email,
      },
    });

    if (!resultado.ok) {
      let erro = String(resultado.error || "A prefeitura recusou a nota.");

      // Recusa por número repetido: o texto da prefeitura não diz o que fazer.
      if (/E0014|já existe/i.test(erro)) {
        const conhecido = await this.ultimoRpsConhecido(
          dados.ambiente || "homologacao",
        );
        erro += conhecido.ultimoRps
          ? ` — O RPS ${numeroRps} já foi usado. O último gravado aqui é ${conhecido.ultimoRps}; tente informando esse número.`
          : ` — O RPS ${numeroRps} já foi usado. Informe o último número realmente emitido.`;
      }

      mensalidade.nfseErro = erro.slice(0, 2000);
      await this.mensalidadeRepo.save(mensalidade);
      throw new Error(erro);
    }

    mensalidade.nfseId = resultado.nfseId ?? null;
    mensalidade.nfseNumero = resultado.numero ?? null;
    mensalidade.nfseChave = resultado.chave ?? null;
    mensalidade.nfseEmitidaEm = new Date();
    // O aviso fica registrado, mas a nota conta como emitida: é o que impede
    // alguém de emitir a mesma nota duas vezes na prefeitura.
    mensalidade.nfseErro = resultado.aviso ?? null;
    await this.mensalidadeRepo.save(mensalidade);

    return mensalidade;
  }

  /**
   * Registra uma nota que já foi emitida na prefeitura mas não ficou gravada
   * aqui. Não emite nada: só amarra o número à mensalidade, para ninguém
   * emitir a segunda via da mesma nota.
   */
  async vincularNfse(
    mensalidadeId: number,
    dados: {
      numero: string;
      chave?: string;
      emitidaEm?: string;
      ambiente?: string;
    },
  ) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: mensalidadeId },
    });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");

    const numero = String(dados.numero || "").trim();
    if (!numero) throw new Error("Informe o número da nota.");

    mensalidade.nfseNumero = numero;
    mensalidade.nfseChave = dados.chave?.trim() || mensalidade.nfseChave;
    mensalidade.nfseEmitidaEm = dados.emitidaEm
      ? new Date(dados.emitidaEm)
      : new Date();
    mensalidade.nfseErro = null;

    // Por padrão a nota também entra na tabela `nfse`, para aparecer na
    // busca de NFS-e (imprimir, baixar, cancelar) junto das outras.
    await this.registrarNaBuscaNfse(mensalidade, dados.ambiente || "producao");

    return this.mensalidadeRepo.save(mensalidade);
  }

  /**
   * Garante que a nota da mensalidade tenha a sua linha na tabela `nfse`,
   * que é de onde a tela de busca de NFS-e lê.
   *
   * A emissão por aqui já grava essa linha; ficam de fora as notas
   * registradas pelo "Já emitida" e as que falharam ao gravar depois de
   * aceitas na prefeitura. Primeiro tenta achar a linha (pela chave ou pelo
   * número); só cria se não existir. Devolve o que fez.
   */
  async registrarNaBuscaNfse(
    mensalidade: LicencaMensalidade,
    ambiente: string,
  ): Promise<"ja_estava" | "vinculada" | "criada" | "sem_nota"> {
    if (!mensalidade.nfseNumero) return "sem_nota";
    const repo = LocalDataSource.getRepository(NFSE);

    if (mensalidade.nfseId) {
      const existente = await repo.findOne({
        where: { id: mensalidade.nfseId },
      });
      if (existente) return "ja_estava";
    }

    const referencia = `LICENCA-${mensalidade.licencaId}`;
    const numero = Number(mensalidade.nfseNumero) || 0;
    const encontrada = mensalidade.nfseChave
      ? await repo.findOne({ where: { chaveNfse: mensalidade.nfseChave } })
      : await repo.findOne({
          where: { login: referencia, numeroNfe: numero, ambiente },
        });
    if (encontrada) {
      mensalidade.nfseId = encontrada.id;
      return "vinculada";
    }

    const licenca = await this.licencaRepo.findOne({
      where: { id: mensalidade.licencaId },
    });
    const emitidaEm = mensalidade.nfseEmitidaEm
      ? new Date(mensalidade.nfseEmitidaEm)
      : new Date();
    const [ano, mes] = mensalidade.competencia.split("-").map(Number);
    const { cnpj, inscricao } = nfseController.prestadorEmissao();

    const registro = repo.create({
      login: referencia,
      // RPS desconhecido para nota registrada na mão: 0 não interfere na
      // sugestão do próximo RPS, que usa o maior número gravado.
      numeroRps: 0,
      serieRps: "",
      tipoRps: 1,
      dataEmissao: emitidaEm,
      competencia: new Date(ano, (mes || 1) - 1, 1),
      valorServico: Number(mensalidade.valor),
      aliquota: 0,
      issRetido: 2,
      responsavelRetencao: 1,
      itemListaServico: "010501",
      discriminacao: `Licenciamento de uso do software ${mensalidade.software ?? ""} - competencia ${mensalidade.competencia}`,
      codigoMunicipio: 0,
      exigibilidadeIss: 1,
      cnpjPrestador: cnpj,
      inscricaoMunicipalPrestador: inscricao,
      cpfTomador: String(licenca?.documento || "").replace(/\D/g, ""),
      razaoSocialTomador:
        licenca?.razao_social ||
        licenca?.cliente_nome ||
        mensalidade.clienteNome ||
        "",
      enderecoTomador: licenca?.endereco || "",
      numeroEndereco: licenca?.numero || "",
      complemento: licenca?.complemento || undefined,
      bairro: licenca?.bairro || "",
      uf: licenca?.uf || "SP",
      cep: String(licenca?.cep || "").replace(/\D/g, ""),
      telefoneTomador:
        String(licenca?.telefone || "").replace(/\D/g, "") || undefined,
      emailTomador: licenca?.email || undefined,
      optanteSimplesNacional: 1,
      incentivoFiscal: 2,
      ambiente,
      status: mensalidade.nfseCanceladaEm ? "Cancelada" : "Ativa",
      numeroNfe: numero,
      modelo: "sefin",
      chaveNfse: mensalidade.nfseChave || null,
      idDps: null,
      // A busca filtra por esta data: fica a da emissão, não a da migração.
      timestamp: emitidaEm,
    });
    await repo.save(registro);
    mensalidade.nfseId = registro.id;
    return "criada";
  }

  /**
   * Botão "Migrar notas para a busca": passa por todas as mensalidades com
   * nota e garante a linha de cada uma na tabela `nfse`. Pode rodar quantas
   * vezes quiser; o que já está lá não é duplicado.
   */
  async migrarNotasParaBusca(ambiente: string) {
    const comNota = await this.mensalidadeRepo.find({
      where: { nfseNumero: Not(IsNull()) },
    });

    const resumo = {
      total: comNota.length,
      jaEstavam: 0,
      vinculadas: 0,
      criadas: 0,
      erros: [] as string[],
    };
    for (const mensalidade of comNota) {
      try {
        const feito = await this.registrarNaBuscaNfse(mensalidade, ambiente);
        if (feito === "ja_estava") resumo.jaEstavam++;
        if (feito === "vinculada") resumo.vinculadas++;
        if (feito === "criada") resumo.criadas++;
        if (feito === "vinculada" || feito === "criada")
          await this.mensalidadeRepo.save(mensalidade);
      } catch (erro: any) {
        resumo.erros.push(
          `Nota ${mensalidade.nfseNumero} (${mensalidade.clienteNome}): ${erro?.message || erro}`,
        );
      }
    }
    return resumo;
  }

  /**
   * Nota cancelada pela tela de busca de NFS-e muda só a tabela `nfse`.
   * Traz esse cancelamento para a mensalidade, senão ela seguiria mostrando
   * a nota como válida.
   */
  private async sincronizarCancelamentos(mensalidades: LicencaMensalidade[]) {
    const pendentes = mensalidades.filter(
      (m) => m.nfseId && m.nfseNumero && !m.nfseCanceladaEm,
    );
    if (!pendentes.length) return;

    const canceladas = await LocalDataSource.getRepository(NFSE).find({
      where: {
        id: In(pendentes.map((m) => m.nfseId as number)),
        status: "Cancelada",
      },
      select: { id: true },
    });
    const ids = new Set(canceladas.map((n) => n.id));
    for (const m of pendentes) {
      if (!ids.has(m.nfseId as number)) continue;
      m.nfseCanceladaEm = new Date();
      await this.mensalidadeRepo.save(m);
    }
  }

  /**
   * Último RPS já usado no ambiente, lido das notas gravadas.
   *
   * Serve para o campo vir preenchido em vez de depender de memória: repetir
   * um número que já saiu faz a prefeitura recusar com N-E0014.
   */
  async ultimoRpsConhecido(ambiente: string) {
    const repo = LocalDataSource.getRepository(NFSE);
    const ultima = await repo.findOne({
      where: { ambiente },
      order: { numeroRps: "DESC" },
    });

    return {
      ambiente,
      ultimoRps: ultima?.numeroRps ?? null,
      serie: ultima?.serieRps ?? null,
      emitidaEm: ultima?.timestamp ?? null,
    };
  }

  /**
   * Cancela a NFS-e na prefeitura (evento 101101) e guarda a data do
   * cancelamento. A nota continua registrada aqui, cancelada — apagar o
   * registro é outra ação.
   */
  async cancelarNfse(
    mensalidadeId: number,
    dados: { password: string; ambiente: string },
  ) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: mensalidadeId },
    });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");
    if (!mensalidade.nfseNumero)
      throw new Error("Esta mensalidade não tem nota emitida.");
    if (mensalidade.nfseCanceladaEm)
      throw new Error("Esta nota já está cancelada.");
    if (!mensalidade.nfseChave)
      throw new Error(
        "Chave da NFS-e não registrada. Informe a chave pelo botão 'Já emitida' antes de cancelar.",
      );
    if (!dados?.password) throw new Error("Informe a senha do certificado.");

    const resultado = await nfseController.cancelarNfsePorChave(
      mensalidade.nfseChave,
      dados.password,
      dados.ambiente || "homologacao",
    );

    if (!resultado.ok) {
      mensalidade.nfseErro = String(
        resultado.error || "Prefeitura rejeitou o cancelamento",
      ).slice(0, 2000);
      await this.mensalidadeRepo.save(mensalidade);
      throw new Error(mensalidade.nfseErro);
    }

    mensalidade.nfseCanceladaEm = new Date();
    mensalidade.nfseErro = null;
    return this.mensalidadeRepo.save(mensalidade);
  }

  /**
   * Tira a nota desta mensalidade só aqui dentro.
   *
   * Não cancela nada na prefeitura: se a nota estiver válida lá, ela continua
   * valendo, e a mensalidade volta a permitir emissão — ou seja, dá para
   * emitir uma segunda nota para o mesmo mês sem querer.
   */
  async desvincularNfse(mensalidadeId: number) {
    const mensalidade = await this.mensalidadeRepo.findOne({
      where: { id: mensalidadeId },
    });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");

    mensalidade.nfseId = null;
    mensalidade.nfseNumero = null;
    mensalidade.nfseChave = null;
    mensalidade.nfseEmitidaEm = null;
    mensalidade.nfseCanceladaEm = null;
    mensalidade.nfseErro = null;

    return this.mensalidadeRepo.save(mensalidade);
  }

  /** Baixa manual, para pagamento fora do Pix. */
  async baixarManual(id: number, valorPago?: string | number) {
    const mensalidade = await this.mensalidadeRepo.findOne({ where: { id } });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");

    mensalidade.status = "paga";
    mensalidade.formaPagamento = "manual";
    mensalidade.valorPago =
      valorPago !== undefined
        ? Number(String(valorPago).replace(",", ".")).toFixed(2)
        : mensalidade.valor;
    mensalidade.pagoEm = new Date();

    return this.mensalidadeRepo.save(mensalidade);
  }

  /**
   * Reabre uma mensalidade baixada na mão, por engano.
   *
   * Baixa por Pix não se reabre: ela veio de um pagamento confirmado pela
   * Efí, com endToEndId. Reabrir cobraria de novo quem já pagou.
   */
  async reabrir(id: number) {
    const mensalidade = await this.mensalidadeRepo.findOne({ where: { id } });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");
    if (mensalidade.formaPagamento === "pix") {
      throw new Error(
        "Esta mensalidade foi paga por Pix e não pode ser reaberta.",
      );
    }

    mensalidade.status = "aberta";
    mensalidade.formaPagamento = null;
    mensalidade.valorPago = null;
    mensalidade.pagoEm = null;

    return this.mensalidadeRepo.save(mensalidade);
  }

  async cancelar(id: number) {
    const mensalidade = await this.mensalidadeRepo.findOne({ where: { id } });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");
    mensalidade.status = "cancelada";
    return this.mensalidadeRepo.save(mensalidade);
  }

  /**
   * Apaga a mensalidade.
   *
   * Se ela tiver Pix e não estiver paga, a cobrança é removida na Efí antes,
   * senão o cliente ainda conseguiria pagar um Pix que não baixa nada. Nota
   * fiscal válida bloqueia: ela ficaria solta, sem mensalidade.
   */
  async remover(id: number) {
    const mensalidade = await this.mensalidadeRepo.findOne({ where: { id } });
    if (!mensalidade) throw new Error("Mensalidade não encontrada.");

    if (mensalidade.nfseNumero && !mensalidade.nfseCanceladaEm)
      throw new Error(
        `Esta mensalidade tem a NFS-e ${mensalidade.nfseNumero}. Cancele ou desvincule a nota antes de remover.`,
      );

    if (mensalidade.txid && mensalidade.status !== "paga") {
      try {
        const efipay = new EfiPay(options);
        await efipay.pixUpdateCharge(
          { txid: mensalidade.txid },
          // A API (padrão Bacen) aceita o status no PATCH da cob; o tipo do
          // SDK é que não traz o campo.
          { status: "REMOVIDA_PELO_USUARIO_RECEBEDOR" } as any,
        );
      } catch (erro: any) {
        // Cobrança já expirada ou removida não aceita a alteração: segue.
        console.warn(
          `⚠️ Licença: não deu para remover a cobrança ${mensalidade.txid} na Efí.`,
          erro?.mensagem || erro?.message || erro,
        );
      }
    }

    await this.mensalidadeRepo.delete(id);
  }
}

export default new LicencaMensalidadeService();
export {
  competenciaDe,
  vencimentoDaCompetencia,
  expiracaoPixSegundos,
  MAX_MESES_ADIANTADOS,
};
