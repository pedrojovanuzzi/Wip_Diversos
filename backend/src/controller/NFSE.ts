import * as fs from "fs";
import * as path from "path";
import * as tls from "tls";
import * as dotenv from "dotenv";
import { Request, Response } from "express";
import { DOMParser, XMLSerializer } from "xmldom";
import axios from "axios";
import moment from "moment-timezone";
import { In, Between, IsNull, Not, Like, Raw } from "typeorm";
import { parseStringPromise } from "xml2js";
import PDFDocument from "pdfkit";

import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import { NFSE } from "../entities/NFSE";
import { ClientesEntities } from "../entities/ClientesEntities";
import { Faturas } from "../entities/Faturas";
import { Jobs } from "../entities/Jobs";

import { formatBRL, nomeStreaming } from "../config/servicosAdicionais";
import {
  buscarResumoCameras,
  buscarResumoCameraDeUmLogin,
  nomeServicoCamera,
  sqlTagServico,
} from "../services/servicosAdicionaisNomes";

import { NfseXmlFactory } from "../services/nfse/NfseXmlFactory";
import {
  ACAO_NACIONAL,
  MensagemNacional,
  NfseNacionalXmlFactory,
  NotaNacional,
  URL_WS_NACIONAL,
  lerMensagens,
  lerNotas,
  lerStatus,
  notaNacionalNoFormatoAbrasf,
} from "../services/nfse/NfseNacionalXmlFactory";
import { validarCertificadoPfx } from "../utils/certUtils";
import { FiorilliProvider } from "../services/nfse/FiorilliProvider";
import { SefinNacionalProvider } from "../services/nfse/SefinNacionalProvider";

dotenv.config();

/** Município do prestador (Arealva-SP): emissão e local da prestação. */
const CODIGO_MUNICIPIO = "3503406";

/**
 * Código IBGE do município emissor (`cLocEmi` e local da prestação).
 *
 * Arealva nos dois ambientes: na API nacional a produção restrita usa o
 * prestador e o município reais. O município de teste da Fiorilli (3507506)
 * só valia no servidor de homologação dela, que não emite mais.
 */
function codigoMunicipioEmissor(_ambiente: string): string {
  // O .env só entra se um dia o município mudar.
  const configurado = String(process.env.MUNICIPIO_IBGE ?? "").replace(
    /\D/g,
    "",
  );
  return /^\d{7}$/.test(configurado) ? configurado : CODIGO_MUNICIPIO;
}

/**
 * Mesma DPS com a inscrição municipal do prestador na outra forma: com a
 * máscara do ISSWeb ("2195-00/14") ou só números ("21950014"). Só mexe no IM
 * dentro de <prest>, nunca no do tomador. Devolve null se não houver o que
 * trocar.
 */
function trocarInscricaoDoPrestador(
  xml: string,
): { xml: string; de: string; para: string } | null {
  const prest = xml.match(/<prest>[\s\S]*?<\/prest>/);
  if (!prest) return null;
  const atual = prest[0].match(/<IM>([^<]*)<\/IM>/);
  if (!atual) return null;

  const de = atual[1];
  const soNumeros = de.replace(/\D/g, "");
  const comMascara = String(process.env.MUNICIPIO_INCRICAO || "").trim();
  const para = de === soNumeros ? comMascara : soNumeros;
  if (!para || para === de) return null;

  const novoPrest = prest[0].replace(`<IM>${de}</IM>`, `<IM>${para}</IM>`);
  return { xml: xml.replace(prest[0], novoPrest), de, para };
}

/** Código IBGE da cidade do tomador; sem resposta válida, fica o do prestador. */
async function codigoIbgeDaCidade(cidade?: string | null): Promise<string> {
  if (!cidade) return CODIGO_MUNICIPIO;
  try {
    const resp = await axios.get(
      `https://servicodados.ibge.gov.br/api/v1/localidades/municipios/${encodeURIComponent(cidade)}`,
      { timeout: 10000 },
    );
    const id = String(resp.data?.id ?? "");
    return /^\d{7}$/.test(id) ? id : CODIGO_MUNICIPIO;
  } catch {
    return CODIGO_MUNICIPIO;
  }
}

/** Texto curto das mensagens da prefeitura, para o resultado do job/tela. */
function resumoMensagens(mensagens: MensagemNacional[]): string {
  return mensagens
    .map((m) => [m.codigo, m.mensagem, m.correcao].filter(Boolean).join(" - "))
    .join(" | ");
}

/**
 * Próximo RPS a partir do último informado pelo usuário.
 *
 * A NFSE passou a exigir o número do RPS digitado: não dá mais para descobrir
 * sozinho qual é o próximo. O usuário informa o último usado e a nota sai com
 * o seguinte; num lote, cada nota seguinte soma mais um.
 *
 * Devolve `null` quando o valor não é um número inteiro (vazio, letras, etc.).
 */
function proximoNumeroRps(ultimo: unknown): number | null {
  const texto = String(ultimo ?? "").trim();
  if (!/^\d+$/.test(texto)) return null;
  return Number(texto) + 1;
}

/** Justificativa do evento de cancelamento (101101) da NFS-e Nacional. */
type MotivoCancelamento = { codigo: "1" | "2" | "9"; descricao: string };

/**
 * Valida o motivo vindo da tela. O leiaute aceita só os códigos 1 (erro na
 * emissão), 2 (serviço não prestado) e 9 (outros), com descrição de 15 a 255
 * caracteres. Sem nada informado, mantém o padrão antigo (código 2).
 */
function motivoCancelamento(
  codigo: unknown,
  descricao: unknown,
): MotivoCancelamento | { erro: string } {
  const cod = String(codigo ?? "2").trim();
  if (cod !== "1" && cod !== "2" && cod !== "9") {
    return { erro: "Motivo de cancelamento inválido (use 1, 2 ou 9)." };
  }
  const texto = String(descricao ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!texto) {
    const padrao = {
      "1": "Erro na emissao da NFS-e - cancelamento solicitado pelo prestador",
      "2": "Servico nao prestado - cancelamento solicitado pelo prestador",
      "9": "Cancelamento solicitado pelo prestador",
    } as const;
    return { codigo: cod, descricao: padrao[cod] };
  }
  if (texto.length < 15 || texto.length > 255) {
    return {
      erro: "A descrição do motivo precisa ter entre 15 e 255 caracteres.",
    };
  }
  return { codigo: cod, descricao: texto };
}

/** Login normalizado para comparar nota (banco local) com cliente (MKAuth). */
function chaveLogin(login: unknown): string {
  return String(login ?? "")
    .trim()
    .toUpperCase();
}

/**
 * "AAAA-MM" de uma data. Coluna `date` do MySQL chega como texto
 * "AAAA-MM-DD" e não pode virar Date (o fuso jogaria para o dia anterior).
 */
function mesAno(valor: Date | string): string {
  if (typeof valor === "string") return valor.slice(0, 7);
  const d = new Date(valor);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

class NFSEController {
  private certPath = path.resolve(__dirname, "../files/certificado.pfx");
  private TEMP_DIR = path.resolve(__dirname, "../files");
  private homologacao: boolean = false;
  private WSDL_URL = "";
  private PASSWORD = "";

  /** XML ABRASF: só para consultar/cancelar as notas antigas. */
  private xmlFactory: NfseXmlFactory;
  /** XML da NFS-e Nacional: emissão, cancelamento e consulta das notas novas. */
  private nacionalXml: NfseNacionalXmlFactory;
  /** Web service nacional (IssWebWSNacional). */
  private fiorilliProvider: FiorilliProvider;
  /** Web service antigo (IssWebWS / ABRASF), mantido para as notas antigas. */
  private legacyProvider: FiorilliProvider;
  /** API nacional (Sefin Nacional NFS-e): emissão desde 01/10/2026. */
  private sefin!: SefinNacionalProvider;
  private ultimoNumeroLote = 0;

  constructor() {
    this.xmlFactory = new NfseXmlFactory();
    this.nacionalXml = new NfseNacionalXmlFactory();
    this.legacyProvider = new FiorilliProvider(
      this.certPath,
      this.TEMP_DIR,
      "",
    );
    // Provider will be initialized properly when we have the WSDL URL set in 'iniciar' or defaults
    // For now we set partial defaults, but WSDL might change based on 'homologacao'
    this.fiorilliProvider = new FiorilliProvider(
      this.certPath,
      this.TEMP_DIR,
      "",
    );

    this.uploadCertificado = this.uploadCertificado.bind(this);
    this.iniciar = this.iniciar.bind(this);
    this.processarGeracaoNfseJob = this.processarGeracaoNfseJob.bind(this);
    // this.gerarRpsXml = this.gerarRpsXml.bind(this); // Refactored into internal helper or factory usage
    this.imprimirNFSE = this.imprimirNFSE.bind(this);
    this.verificaRps = this.verificaRps.bind(this);
    this.cancelarNfse = this.cancelarNfse.bind(this);
    this.processarCancelamentoNfseJob =
      this.processarCancelamentoNfseJob.bind(this);
    this.setPassword = this.setPassword.bind(this);
    this.setNfseNumber = this.setNfseNumber.bind(this);
    this.setNfseStatus = this.setNfseStatus.bind(this);
    this.BuscarNSFE = this.BuscarNSFE.bind(this);
    this.BuscarNSFEDetalhes = this.BuscarNSFEDetalhes.bind(this);
    this.BuscarClientes = this.BuscarClientes.bind(this);
    this.removerAcentos = this.removerAcentos.bind(this);
    this.GerarNfseAvulsa = this.GerarNfseAvulsa.bind(this);
    this.gerarRelatorioPdf = this.gerarRelatorioPdf.bind(this);
  }

  private configureProvider(ambiente: string = "producao") {
    const homologacao = ambiente === "homologacao";

    // Emissão passou para a NFS-e Nacional.
    this.WSDL_URL = homologacao
      ? URL_WS_NACIONAL.homologacao
      : URL_WS_NACIONAL.producao;
    this.fiorilliProvider = new FiorilliProvider(
      this.certPath,
      this.TEMP_DIR,
      this.WSDL_URL,
    );

    // Emissão, consulta e cancelamento das notas novas: API nacional.
    this.sefin = new SefinNacionalProvider(
      this.certPath,
      this.TEMP_DIR,
      ambiente,
    );

    // O ABRASF continua para as notas emitidas antes da troca.
    this.legacyProvider = new FiorilliProvider(
      this.certPath,
      this.TEMP_DIR,
      homologacao
        ? "http://fi1.fiorilli.com.br:5663/IssWeb-ejb/IssWebWS/IssWebWS?wsdl"
        : "https://wsnfe.arealva.sp.gov.br:8443/IssWeb-ejb/IssWebWS/IssWebWS?wsdl",
    );
  }

  private prestadorDoAmbiente(ambiente: string) {
    const homologacao = ambiente === "homologacao";
    return {
      cnpj:
        (homologacao
          ? process.env.MUNICIPIO_CNPJ_TEST
          : process.env.MUNICIPIO_LOGIN) || "",
      inscricao:
        (homologacao
          ? process.env.MUNICIPIO_INCRICAO_TEST
          : process.env.MUNICIPIO_INCRICAO) || "",
    };
  }

  /**
   * Prestador que emite a nota.
   *
   * Na API nacional o ambiente de teste (produção restrita) usa o prestador
   * real: o CNPJ e a inscrição de teste do .env eram do servidor de
   * homologação da Fiorilli, que não emite mais.
   */
  public prestadorEmissao() {
    return {
      cnpj: process.env.MUNICIPIO_LOGIN || "",
      // A inscrição precisa ser igual à do Cadastro Nacional (CNC), que pode
      // estar em formato diferente do ISSWeb. MUNICIPIO_IM_NACIONAL permite
      // fixar a forma certa sem depender da segunda tentativa.
      inscricao:
        process.env.MUNICIPIO_IM_NACIONAL ||
        process.env.MUNICIPIO_INCRICAO ||
        "",
    };
  }

  /**
   * Assina cada DPS e envia à API nacional (Sefin Nacional NFS-e).
   *
   * Desde 01/10/2026 Arealva emite pelo padrão nacional; o webservice da
   * Fiorilli ficou só para consulta. A API nacional não tem lote: cada DPS é
   * um POST, e cada uma recebe a sua nota ou os seus erros — o formato do
   * retorno é o mesmo de antes, então quem chama não muda.
   */
  private async enviarDpsNacional(
    dps: { id: string; xml: string }[],
    password: string,
    _ambiente: string,
  ): Promise<{
    responseXml: string;
    porDps: Map<string, { nota?: NotaNacional; erros: MensagemNacional[] }>;
  }> {
    if (!fs.existsSync("log")) fs.mkdirSync("log", { recursive: true });

    const porDps = new Map<
      string,
      { nota?: NotaNacional; erros: MensagemNacional[] }
    >();
    const respostas: unknown[] = [];

    for (const d of dps) {
      const enviar = async (xml: string) => {
        const assinada = this.fiorilliProvider.assinarXml(
          xml,
          "infDPS",
          password,
        );
        fs.appendFileSync("./log/xml_log.txt", assinada + "\n", "utf8");
        return this.sefin.emitir(assinada, password);
      };

      let r = await enviar(d.xml);

      // E0116: a inscrição municipal enviada não é a que está no Cadastro
      // Nacional (CNC). O ISSWeb usava a máscara "2195-00/14"; o cadastro
      // nacional costuma guardar só os números. Uma DPS recusada não vira
      // nota, então tentar de novo com a outra forma não tem efeito fiscal.
      if (!r.ok && r.erros.some((e) => e.codigo === "E0116")) {
        const alternativa = trocarInscricaoDoPrestador(d.xml);
        if (alternativa) {
          console.log(
            `[Sefin Nacional] DPS ${d.id}: E0116 com a IM "${alternativa.de}", tentando "${alternativa.para}".`,
          );
          const segunda = await enviar(alternativa.xml);
          if (segunda.ok) {
            console.log(
              `[Sefin Nacional] A IM aceita no cadastro nacional é "${alternativa.para}". Ajuste MUNICIPIO_IM_NACIONAL no .env para evitar a segunda tentativa.`,
            );
          }
          r = segunda.ok ? segunda : r;
        }
      }

      respostas.push({ idDps: d.id, status: r.status, resposta: r.bruto });
      console.log(
        `[Sefin Nacional] DPS ${d.id}: HTTP ${r.status} | chave=${r.chaveAcesso ?? "-"} | erros=${r.erros.length}`,
      );

      if (!r.ok) {
        porDps.set(d.id, {
          erros: r.erros.map((e) => ({
            codigo: e.codigo,
            mensagem: e.mensagem,
            correcao: e.correcao,
            idDps: d.id,
          })),
        });
        continue;
      }

      // A nota vem no XML devolvido; a chave também vem solta no JSON, e é a
      // dela que vale se o XML não puder ser lido.
      const [lida] = lerNotas(r.xml || "");
      const nota: NotaNacional | undefined = lida
        ? { ...lida, chave: r.chaveAcesso || lida.chave, idDps: d.id }
        : r.chaveAcesso
          ? ({
              numero: "",
              chave: r.chaveAcesso,
              idDps: d.id,
              elemento: undefined as any,
            } as NotaNacional)
          : undefined;

      porDps.set(d.id, {
        nota,
        erros: nota
          ? []
          : [
              {
                codigo: String(r.status),
                mensagem: "A API aceitou a DPS mas não devolveu a NFS-e.",
                idDps: d.id,
              },
            ],
      });
    }

    return { responseXml: JSON.stringify(respostas), porDps };
  }

  /**
   * Recebe o certificado A1 e só o coloca em uso depois de abrir o PKCS#12 com a
   * senha informada.
   *
   * Antes esta rota respondia "enviado com sucesso" sem olhar nada: um arquivo
   * recusado pelo filtro, ou a senha errada, só apareciam muito depois, na
   * emissão, como um "mac verify failure" sem contexto — e o certificado que
   * estava funcionando já tinha sido sobrescrito.
   */
  public async uploadCertificado(req: Request, res: Response) {
    const arquivo = (req.files as Express.Multer.File[] | undefined)?.[0];
    const tempDir = path.join(__dirname, "..", "temp");
    // Arquivo temporário gravado por nós: writeFileSync fecha o descritor antes
    // de retornar, então a validação (que abre o arquivo pelo caminho) não
    // esbarra em lock no Windows.
    let temporario: string | null = null;

    const limpar = () => {
      if (!temporario) return;
      try {
        fs.unlinkSync(temporario);
      } catch {
        /* já removido */
      }
      temporario = null;
    };

    try {
      if (!arquivo?.buffer?.length) {
        res.status(400).json({
          erro: "Nenhum arquivo recebido. Selecione o certificado .pfx (ou .p12).",
        });
        return;
      }

      const senha = String(req.body?.password ?? "");
      if (!senha) {
        res.status(400).json({ erro: "Informe a senha do certificado." });
        return;
      }

      fs.mkdirSync(tempDir, { recursive: true });
      temporario = path.join(tempDir, `upload_certificado_${Date.now()}.pfx`);
      fs.writeFileSync(temporario, arquivo.buffer);

      const falha = validarCertificadoPfx(temporario, senha, tempDir);
      if (falha) {
        limpar();
        res
          .status(400)
          .json({ erro: `${falha} O certificado anterior foi mantido.` });
        return;
      }

      const destino = path.join(__dirname, "..", "files", "certificado.pfx");
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, arquivo.buffer);
      limpar();

      res.status(200).json({
        mensagem: "Certificado enviado e validado com sucesso.",
      });
    } catch (error: any) {
      limpar();
      console.error("Erro no upload do certificado:", error?.message || error);
      res
        .status(500)
        .json({ erro: "Erro ao processar o upload do certificado." });
    }
  }

  async iniciar(req: Request, res: Response) {
    try {
      let {
        password,
        clientesSelecionados,
        aliquota,
        service,
        reducao,
        ambiente,
        lastNfe,
        ultimoRps,
      } = req.body;

      // A NFSE passou a exigir o número do RPS: o usuário informa o último
      // usado e as notas saem a partir do seguinte.
      const rpsNumber = proximoNumeroRps(ultimoRps);
      if (rpsNumber === null) {
        res.status(400).json({ erro: "Informe o último número de RPS usado." });
        return;
      }
      this.PASSWORD = password;

      console.log(aliquota);
      console.log(ambiente);

      this.homologacao = ambiente === "homologacao";
      console.log("Servidor Localhost?: " + this.homologacao);

      this.configureProvider(ambiente);
      console.log(this.WSDL_URL);

      aliquota = aliquota?.trim() ? aliquota : "5.0000";
      // A alíquota de 2,5% era a do prestador de teste da Fiorilli; na API
      // nacional o teste usa a mesma regra da produção.
      aliquota = aliquota.replace(",", ".").replace("%", "");
      if (!service) service = "Servico de Suporte Tecnico";

      if (!reducao) reducao = 60;
      let reducaoStr = String(reducao).replace(",", ".").replace("%", "");
      reducao = Number(reducaoStr) / 100;

      console.log(reducao);

      const job = AppDataSource.getRepository(Jobs).create({
        name: "Gerar Notas NFSe",
        description: "Notas Sendo Geradas em Segundo Plano",
        status: "pendente",
        total: clientesSelecionados.length,
        processados: 0,
      });
      await AppDataSource.getRepository(Jobs).save(job);

      this.processarGeracaoNfseJob(
        job,
        password,
        clientesSelecionados,
        "EnviarLoteRpsSincronoEnvio",
        aliquota,
        ambiente,
        service,
        reducao,
        Number(lastNfe),
        rpsNumber ? Number(rpsNumber) : undefined,
      );

      res.status(200).json({
        message: "Notas Sendo Geradas em Segundo Plano!",
        job: job.id,
      });
    } catch {
      res.status(500).json({ erro: "Erro ao criar o RPS." });
    }
  }

  async processarGeracaoNfseJob(
    job: Jobs,
    password: string,
    ids: string[],
    SOAPAction: string,
    aliquota: string,
    ambiente: string,
    service: string,
    reducao: number,
    lastNfe: number,
    rpsNumber?: number,
  ) {
    const respArr: any[] = [];
    try {
      // Logic for fetching initial NSFE number
      const NsfeData = AppDataSource.getRepository(NFSE);

      // Determine Target Series
      let targetSeries = "1";
      if (ambiente === "homologacao") {
        targetSeries = "wip99";
      } else {
        // Find last used production series (not wip99)
        const lastProd = await NsfeData.findOne({
          where: { serieRps: Not("wip99") },
          order: { id: "DESC" },
        });
        targetSeries = lastProd?.serieRps || "1";
      }

      console.log("Serie alvo: " + targetSeries);

      // Find last RPS for this specific series to determine next number
      let lastRpsForSeries = await NsfeData.findOne({
        where: { serieRps: targetSeries },
        order: { numeroRps: "DESC" },
      });

      console.log("Último RPS no banco local:", lastRpsForSeries);

      // O número da NFS-e vem na resposta da API nacional, nota a nota. Antes
      // ele era deduzido consultando o ISSWeb a partir da "última NF-e", que
      // agora só serve para consulta das notas antigas.
      const nextRpsNumber =
        rpsNumber ||
        (lastRpsForSeries?.numeroRps ? lastRpsForSeries.numeroRps + 1 : 1);
      let currentRpsNumber = nextRpsNumber;
      console.log(`✅ Primeiro RPS do lote: ${currentRpsNumber}`);

      // Provisório: cada nota é gravada com o número devolvido pela API.
      let currentNfseNumber = Number(lastNfe) > 0 ? Number(lastNfe) + 1 : 0;

      let nfseBase: any;

      if (!lastRpsForSeries) {
        nfseBase = {};
        nfseBase.tipoRps = 1;
        nfseBase.itemListaServico = "17.01";
        nfseBase.issRetido = 2;
        nfseBase.responsavelRetencao = 1;
        nfseBase.exigibilidadeIss = 1;
        nfseBase.optanteSimplesNacional = 1;
        nfseBase.incentivoFiscal = 2;
      } else {
        // Force clone to plain object to avoid TypeORM reference issues
        nfseBase = { ...lastRpsForSeries };
      }

      // Mesmo serviço nos dois ambientes: na API nacional a produção restrita
      // valida contra a parametrização real do município. O "17.01" era o
      // item cadastrado no servidor de teste da Fiorilli.
      {
        nfseBase.tipoRps = 1;
        nfseBase.itemListaServico = "140201";

        nfseBase.issRetido = 2;
        nfseBase.responsavelRetencao = 1;
        nfseBase.exigibilidadeIss = 1;
      }

      console.log(
        ">>>>> DEBUG ITEM LISTA SEVICO (MODIFICADO): " +
          nfseBase.itemListaServico,
      );

      // Pass targetSeries explicitly to prepareRpsData so it doesn't need to re-guess
      const serieToUse = targetSeries;

      console.log(`Ambiente: ${this.homologacao ? "Homologacao" : "Producao"}`);
      console.log(`Serie Alvo: ${serieToUse}`);
      console.log(`✅ Proximo Numero RPS (FINAL): ${currentRpsNumber}`);
      console.log(`✅ Proximo Numero NFSe (FINAL): ${currentNfseNumber}`);

      let contadorProcessados = 0;
      await AppDataSource.getRepository(Jobs).update(job.id, {
        status: "processando",
        processados: 0,
        total: ids.length,
      });

      for (let i = 0; i < ids.length; i += 50) {
        const batch = ids.slice(i, i + 50);
        const dpsDoLote: { id: string; xml: string }[] = [];

        const entitiesToSave: { entidade: NFSE; idDps: string; bid: string }[] =
          [];

        // Process batch
        for (const bid of batch) {
          contadorProcessados++;
          await AppDataSource.getRepository(Jobs).update(job.id, {
            processados: contadorProcessados,
          });
          const { xml, idDps, valorReduzido, rpsData, ClientData, serieRps } =
            await this.prepareRpsData(
              bid,
              aliquota,
              service,
              reducao,
              currentRpsNumber,
              nfseBase as NFSE,
              serieToUse,
              ambiente,
            );

          // A DPS é assinada no envio do lote
          dpsDoLote.push({ id: idDps, xml });

          // Increment number
          currentRpsNumber++;
          currentNfseNumber++;

          // Create entity but DO NOT SAVE yet
          const novoRegistro = NsfeData.create({
            login: rpsData?.login || "",
            numeroRps: currentRpsNumber - 1,
            serieRps: serieRps || "",
            tipoRps: Number(nfseBase?.tipoRps) || 1, // Enforce 1 even if 0
            dataEmissao: rpsData?.processamento
              ? new Date(rpsData.processamento)
              : new Date(),
            competencia: rpsData?.datavenc
              ? new Date(rpsData.datavenc)
              : new Date(),
            valorServico: valorReduzido || 0,
            aliquota: Number(Number(aliquota).toFixed(4)),
            issRetido: nfseBase?.issRetido || 2, // Default 2 (Não)
            responsavelRetencao: nfseBase?.responsavelRetencao || 1, // Default 1 (Tomador)
            itemListaServico: nfseBase?.itemListaServico,
            discriminacao: service,
            codigoMunicipio: nfseBase?.codigoMunicipio || 0,
            exigibilidadeIss: nfseBase?.exigibilidadeIss || 1, // Default 1 (Exigível)
            cnpjPrestador: nfseBase?.cnpjPrestador || "",
            inscricaoMunicipalPrestador:
              nfseBase?.inscricaoMunicipalPrestador || "",
            cpfTomador: ClientData?.cpf_cnpj.replace(/[^0-9]/g, "") || "",
            razaoSocialTomador: ClientData?.nome || "",
            enderecoTomador: ClientData?.endereco || "",
            numeroEndereco: ClientData?.numero || "",
            complemento: ClientData?.complemento || undefined,
            bairro: ClientData?.bairro || "",
            uf: nfseBase?.uf || "",
            cep: ClientData?.cep.replace(/[^0-9]/g, "") || "",
            telefoneTomador:
              ClientData?.celular.replace(/[^0-9]/g, "") || undefined,
            emailTomador: ClientData?.email || undefined,
            optanteSimplesNacional:
              Number(nfseBase?.optanteSimplesNacional) || 1, // Default 2 (Não)
            incentivoFiscal: Number(nfseBase?.incentivoFiscal) || 2, // Default 2 (Não)
            ambiente: ambiente,
            status: "Ativa",
            numeroNfe: currentNfseNumber - 1,
            modelo: "sefin",
            idDps,
            idFatura: rpsData?.id ?? null,
          });
          entitiesToSave.push({ entidade: novoRegistro, idDps, bid });
        }

        // Envia o lote (NFS-e Nacional)
        let envio: Awaited<ReturnType<NFSEController["enviarDpsNacional"]>>;
        try {
          envio = await this.enviarDpsNacional(dpsDoLote, password, ambiente);
        } catch (err: any) {
          console.error("Erro ao enviar o lote de DPS:", err?.message || err);
          for (const bid of batch) {
            respArr.push({
              id: bid,
              success: false,
              error: "Erro na geração do lote",
              detalhes: err?.message || String(err),
            });
          }
          continue;
        }

        // Só vai para o banco a DPS que virou nota.
        for (const item of entitiesToSave) {
          const resultado = envio.porDps.get(item.idDps);

          if (!resultado?.nota) {
            const erros = resultado?.erros || [];
            console.log(
              "DPS recusada:",
              item.idDps,
              erros.length ? resumoMensagens(erros) : "(sem mensagem)",
            );
            respArr.push({
              id: item.bid,
              success: false,
              error: erros.length
                ? "Erro na geração do lote"
                : "Resposta inesperada do servidor",
              detalhes: erros.length
                ? erros.map((m) => ({
                    Codigo: m.codigo,
                    Mensagem: m.mensagem,
                    Correcao: m.correcao,
                  }))
                : envio.responseXml.slice(0, 2000),
            });
            continue;
          }

          item.entidade.chaveNfse = resultado.nota.chave || null;
          if (Number(resultado.nota.numero) > 0) {
            item.entidade.numeroNfe = Number(resultado.nota.numero);
          }

          try {
            await NsfeData.save(item.entidade);
            respArr.push({
              id: item.bid,
              success: true,
              message: "Nota gerada com sucesso",
            });
          } catch (err) {
            console.error("❌ Erro ao salvar entidade no banco:", err);
            respArr.push({
              id: item.bid,
              success: false,
              error: "Erro ao salvar no banco",
              detalhes: err,
            });
          }
        }
      }

      // Cleanup happens automatically or we can force it if provider methods left artifacts (current provider cleanups are handled or minimal)
      // The original code unlinked 'NEW_CERT_PATH' etc, but our provider handles the cert temp file better presumably.
      // If we need to explicitly clean up specific files used by legacy logic:
      const decryptedPath = path.join(
        this.TEMP_DIR,
        "decrypted_certificado.tmp",
      );
      if (fs.existsSync(decryptedPath)) fs.unlinkSync(decryptedPath);

      return respArr;
    } catch (error: any) {
      console.log(error);
      return { status: "500", response: error || "Erro" };
    } finally {
      // --- DEBUG: Log para rastrear o problema ---
      console.log("=== FINALIZANDO JOB ===");
      console.log("Job ID:", job.id);
      console.log("Total de respostas em respArr:", respArr.length);
      console.log("Respostas:", JSON.stringify(respArr, null, 2));

      // Verifica se algum item do array tem success: false
      const teveErro = respArr.some((item) => item.success === false);

      console.log("Teve erro?", teveErro);
      console.log("Status final:", teveErro ? "erro" : "concluido");

      await AppDataSource.getRepository(Jobs).update(job.id, {
        status: teveErro ? "erro" : "concluido",
        resultado: respArr || [],
      });

      console.log("=== JOB ATUALIZADO ===");
    }
  }

  // Refactored helper to prepare data for a single RPS
  private async prepareRpsData(
    id: string,
    aliquota: string,
    service: string,
    reducao: number,
    nfseNumber: number,
    nfseBase: NFSE,
    serieOverride?: string,
    ambiente: string = "producao",
  ) {
    const RPSQuery = MkauthSource.getRepository(Faturas);
    const rpsData = await RPSQuery.findOne({ where: { id: Number(id) } });

    console.log(nfseBase);

    const ClientRepository = MkauthSource.getRepository(ClientesEntities);
    const FaturasRepository = MkauthSource.getRepository(Faturas);
    const FaturasData = await FaturasRepository.findOne({
      where: { id: Number(id) },
    });

    const ClientData = await ClientRepository.findOne({
      where: { login: FaturasData?.login },
    });

    // Fetch IBGE code
    const ibgeId = await codigoIbgeDaCidade(ClientData?.cidade);

    // O desconto do cadastro é da mensalidade; taxa de serviço vai cheia.
    let val =
      ClientData?.desconto && rpsData?.tipo !== "servicos"
        ? Number(rpsData?.valor) - Number(ClientData?.desconto)
        : Number(rpsData?.valor);

    // Calc reduced value for display/db
    let valorReduzido = Number(reducao) === 0 ? val : Number(val) * reducao;
    valorReduzido = Number(valorReduzido.toFixed(2));

    // Calc value for XML (original logic applied reduction to 'val' variable)
    val = val * (1 - reducao);
    val = Number(val.toFixed(2));

    const email =
      ambiente === "homologacao"
        ? "suporte_wiptelecom@outlook.com"
        : ClientData?.email && ClientData.email.trim() !== ""
          ? ClientData.email.trim()
          : "sememail@wiptelecom.com.br";

    // Prestador real nos dois ambientes (API nacional).
    const { cnpj: cnpjPrestador, inscricao: inscricaoPrestador } =
      this.prestadorEmissao();

    const serieRps = serieOverride
      ? serieOverride
      : ambiente === "homologacao"
        ? "wip99"
        : nfseBase?.serieRps;

    const { id: idDps, xml } = this.nacionalXml.createDpsXml({
      ambiente,
      serie: serieRps,
      numero: nfseNumber,
      codigoMunicipio: codigoMunicipioEmissor(ambiente),
      prestador: {
        cnpj: cnpjPrestador || "",
        inscricaoMunicipal: inscricaoPrestador || "",
        // Contribuinte é optante (erro L124 no ABRASF); homologação não.
        // Optante do Simples nos dois ambientes: a API nacional confere com a
        // Receita, e o "nao optante" era do prestador de teste da Fiorilli.
        optanteSimples: "1",
      },
      tomador: {
        cpfCnpj: ClientData?.cpf_cnpj || "",
        nome: ClientData?.nome || "",
        logradouro: this.removerAcentos(ClientData?.endereco),
        numero: ClientData?.numero || "",
        complemento: ClientData?.complemento || "",
        bairro: ClientData?.bairro || "",
        codigoMunicipio: ibgeId,
        cep: ClientData?.cep?.replace(/[^0-9]/g, "") || "",
        telefone: ClientData?.celular?.replace(/[^0-9]/g, "") || "",
        email,
      },
      servico: {
        itemListaServico: nfseBase?.itemListaServico,
        discriminacao: service,
      },
      valores: {
        valorServicos: val,
        aliquota: Number(aliquota).toFixed(4),
        issRetido: nfseBase?.issRetido || 2, // Default: Retido=2 (Não)
      },
    });

    return {
      xml,
      idDps,
      valorReduzido,
      rpsData,
      ClientData,
      FaturasData,
      nfseBase,
      ibgeId,
      serieRps,
    };
  }

  async imprimirNFSE(req: Request, res: Response) {
    const { id, ambiente } = req.body;
    const nfseRepository = AppDataSource.getRepository(NFSE);

    const result = await Promise.all(
      id.map(async (id: string | number) => {
        const nfse = await nfseRepository.findOne({
          where: { id: Number(id), ambiente },
        });

        if (nfse?.modelo === "nacional" || nfse?.modelo === "sefin") {
          return this.BuscarNfseNacionalDetalhes(nfse, ambiente);
        }
        if (nfse) {
          return this.BuscarNSFEDetalhes(
            nfse.numeroRps,
            nfse.serieRps,
            nfse.tipoRps,
            ambiente,
          );
        }
        return { error: `NFSE ${id} não encontrado no banco de dados.` };
      }),
    );

    res.status(200).json(result);
  }

  /**
   * Relatório em PDF das NFS-e selecionadas (vai dentro do ZIP da tela de
   * busca). Só lê o banco: não consulta a prefeitura nem a API nacional.
   */
  async gerarRelatorioPdf(req: Request, res: Response) {
    try {
      const { id, ambiente, dateFilter } = req.body;
      const ids = (Array.isArray(id) ? id : [])
        .map(Number)
        .filter((n: number) => Number.isInteger(n) && n > 0);
      if (!ids.length) {
        res.status(400).json({ error: "Selecione ao menos uma nota." });
        return;
      }

      const notas = await AppDataSource.getRepository(NFSE).find({
        where: { id: In(ids), ...(ambiente ? { ambiente } : {}) },
        order: { numeroNfe: "ASC", id: "ASC" },
      });
      if (!notas.length) {
        res.status(404).json({ error: "Nenhuma nota encontrada." });
        return;
      }

      const dataBR = (d: any) =>
        d ? moment.tz(d, "America/Sao_Paulo").format("DD/MM/YYYY") : "";
      const fmtDoc = (v: string) => {
        const d = String(v || "").replace(/\D/g, "");
        if (d.length === 11)
          return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
        if (d.length === 14)
          return d.replace(
            /(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/,
            "$1.$2.$3/$4-$5",
          );
        return v || "";
      };
      const iss = (n: NFSE) =>
        (Number(n.valorServico) || 0) * ((Number(n.aliquota) || 0) / 100);

      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        "attachment; filename=relatorio_nfse.pdf",
      );

      const doc = new PDFDocument({ margin: 30, size: "A4" });
      doc.pipe(res);

      // Cabeçalho
      doc.rect(0, 0, 595.28, 100).fill("#1e293b");
      doc.fillColor("white").font("Helvetica-Bold").fontSize(20);
      doc.text("Relatório de NFS-e", 30, 30);
      doc.font("Helvetica").fontSize(10);
      doc.text(`Gerado em: ${moment().tz("America/Sao_Paulo").format("DD/MM/YYYY HH:mm")}`, 30, 60);
      let periodo = "Notas selecionadas";
      if (dateFilter?.start && dateFilter?.end) {
        const fmt = (iso: string) =>
          String(iso).substring(0, 10).split("-").reverse().join("/");
        periodo = `${fmt(dateFilter.start)} a ${fmt(dateFilter.end)}`;
      }
      doc.text(
        `Período: ${periodo} · Ambiente: ${ambiente === "homologacao" ? "Homologação" : "Produção"}`,
        30,
        75,
      );
      doc.text(`Total de notas: ${notas.length}`, 365, 60, {
        width: 200,
        align: "right",
      });

      const cols = [
        { key: "nfse", title: "Nº NFS-E", x: 30, w: 40 },
        { key: "rps", title: "RPS", x: 70, w: 62, inteiro: true },
        { key: "tomador", title: "TOMADOR", x: 132, w: 100 },
        { key: "doc", title: "CPF/CNPJ", x: 232, w: 68 },
        { key: "comp", title: "COMPET.", x: 300, w: 44 },
        { key: "emissao", title: "EMISSÃO", x: 344, w: 44 },
        { key: "valor", title: "VALOR", x: 388, w: 54, right: true },
        { key: "iss", title: "ISS", x: 442, w: 44, right: true },
        { key: "status", title: "STATUS", x: 486, w: 79 },
      ] as { key: string; title: string; x: number; w: number; right?: boolean; inteiro?: boolean }[];
      const cell = (txt: string, c: (typeof cols)[number], y: number) => {
        // Coluna "inteiro" (RPS) nunca corta: se não couber, diminui a fonte.
        const tamanho = 7;
        let reduzida = false;
        if (c.inteiro) {
          const larguraTexto = doc.fontSize(tamanho).widthOfString(txt);
          if (larguraTexto > c.w - 6) {
            doc.fontSize(Math.max(4, (tamanho * (c.w - 6)) / larguraTexto));
            reduzida = true;
          }
        }
        doc.text(txt, c.x + 3, y, {
          width: c.w - 6,
          align: c.right ? "right" : "left",
          lineBreak: false,
          ellipsis: !c.inteiro,
          height: 10,
        });
        if (reduzida) doc.fontSize(tamanho);
      };
      const cabecalhoTabela = (y: number) => {
        doc.rect(30, y, 535, 20).fill("#e2e8f0");
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(7);
        cols.forEach((c) => cell(c.title, c, y + 6));
        doc.fillColor("black").font("Helvetica").fontSize(7);
      };

      let y = 120;
      cabecalhoTabela(y);
      y += 20;

      let qtdAtivas = 0;
      let qtdCanceladas = 0;
      let valorAtivas = 0;
      let issAtivas = 0;
      let valorCanceladas = 0;

      notas.forEach((n, i) => {
        if (y > 780) {
          doc.addPage();
          y = 30;
          cabecalhoTabela(y);
          y += 20;
        }
        const cancelada = n.status === "Cancelada";
        const valor = Number(n.valorServico) || 0;
        if (cancelada) {
          qtdCanceladas++;
          valorCanceladas += valor;
        } else {
          qtdAtivas++;
          valorAtivas += valor;
          issAtivas += iss(n);
        }

        if (i % 2 === 1) doc.rect(30, y, 535, 14).fill("#f8fafc");
        doc.fillColor(cancelada ? "#b91c1c" : "black");
        const linha: Record<string, string> = {
          nfse: String(n.numeroNfe ?? ""),
          rps: `${n.numeroRps ?? ""}${n.serieRps ? `/${n.serieRps}` : ""}`,
          tomador: n.razaoSocialTomador || n.login || "",
          doc: fmtDoc(n.cpfTomador),
          comp: dataBR(n.competencia),
          emissao: dataBR(n.dataEmissao),
          valor: formatBRL(valor),
          iss: formatBRL(iss(n)),
          status: n.status || "",
        };
        cols.forEach((c) => cell(linha[c.key], c, y + 4));
        y += 14;
      });
      doc.fillColor("black");

      // Resumo
      if (y > 700) {
        doc.addPage();
        y = 30;
      }
      y += 16;
      doc.moveTo(30, y).lineTo(565, y).strokeColor("#94a3b8").stroke();
      y += 10;
      doc.font("Helvetica-Bold").fontSize(10).text("Resumo", 30, y);
      y += 16;
      doc.font("Helvetica").fontSize(9);
      const resumo: [string, string][] = [
        ["Notas ativas", `${qtdAtivas}`],
        ["Valor das ativas", `R$ ${formatBRL(valorAtivas)}`],
        ["ISS das ativas", `R$ ${formatBRL(issAtivas)}`],
        ["Notas canceladas", `${qtdCanceladas}`],
        ["Valor das canceladas", `R$ ${formatBRL(valorCanceladas)}`],
      ];
      resumo.forEach(([rotulo, valor]) => {
        doc.text(rotulo, 30, y, { width: 150 });
        doc.text(valor, 180, y, { width: 120, align: "right" });
        y += 14;
      });

      doc.end();
    } catch (error) {
      console.error("Erro ao gerar relatório de NFS-e:", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Erro ao gerar o relatório." });
      } else {
        res.end();
      }
    }
  }

  /**
   * Consulta a NFS-e Nacional (pela chave; sem ela, pelo número/série da DPS)
   * e devolve no mesmo formato da consulta ABRASF, usado na impressão.
   */
  // Nome e UF do município pelo código IBGE, guardados na memória. O ZIP e a
  // impressão consultavam o IBGE uma vez por nota, quase sempre para as
  // mesmas poucas cidades, e cada consulta podia levar até 1 s.
  private static municipiosIbge = new Map<string, { nome: string; uf: string }>();

  private async municipioIbge(
    codigo: string | number,
  ): Promise<{ nome: string; uf: string }> {
    const chave = String(codigo);
    const guardado = NFSEController.municipiosIbge.get(chave);
    if (guardado) return guardado;

    const resp = await axios
      .get(
        `https://servicodados.ibge.gov.br/api/v1/localidades/municipios/${chave}`,
        { timeout: 1000 },
      )
      .catch(() => null);
    const municipio = {
      nome: resp?.data?.nome || "",
      uf: resp?.data?.microrregiao?.mesorregiao?.UF?.sigla || "",
    };
    // Falha não fica guardada: na próxima nota tenta de novo.
    if (municipio.nome) NFSEController.municipiosIbge.set(chave, municipio);
    return municipio;
  }

  async BuscarNfseNacionalDetalhes(nfse: NFSE, ambiente: string): Promise<any> {
    try {
      this.configureProvider(ambiente);

      let nota: NotaNacional | undefined;

      if (nfse.modelo === "sefin") {
        // Nota emitida pela API nacional: consulta lá, pela chave. Sem chave
        // gravada, recupera pelo Id da DPS.
        let chave = nfse.chaveNfse;
        if (!chave && nfse.idDps) {
          const porDps = await this.sefin.chaveDaDps(nfse.idDps, this.PASSWORD);
          chave = porDps.chaveAcesso ?? null;
        }
        if (!chave) {
          return {
            status: "error",
            message: "Chave da NFS-e não encontrada para consulta.",
          };
        }

        const consulta = await this.sefin.consultar(chave, this.PASSWORD);
        if (!consulta.ok) {
          return {
            status: "error",
            message: consulta.erros
              .map((e) => [e.codigo, e.mensagem].filter(Boolean).join(" - "))
              .join(" | "),
          };
        }
        [nota] = lerNotas(consulta.xml || "");
      } else {
        // Notas de antes de 01/10/2026: continuam consultáveis no ISSWeb.
        const { cnpj, inscricao } = this.prestadorDoAmbiente(ambiente);
        const soapXml = this.nacionalXml.createConsultaSoap({
          cnpj,
          inscricaoMunicipal: inscricao,
          chaveNfse: nfse.chaveNfse,
          numeroDps: nfse.numeroRps,
          serieDps: nfse.serieRps,
        });

        let response: string;
        try {
          response = await this.fiorilliProvider.sendSoapRequest(
            soapXml,
            ACAO_NACIONAL.consultar,
            this.PASSWORD,
          );
        } catch (err: any) {
          if (!err?.response?.data) throw err;
          response = String(err.response.data);
        }

        [nota] = lerNotas(response);
        if (!nota) {
          const mensagens = lerMensagens(response);
          return {
            status: "error",
            message: mensagens.length
              ? resumoMensagens(mensagens)
              : "NFS-e não encontrada na consulta.",
          };
        }
      }

      if (!nota) {
        return {
          status: "error",
          message: "NFS-e não encontrada na consulta.",
        };
      }

      // Guarda a chave de notas que ainda não a tinham (ex.: consulta por DPS).
      if (!nfse.chaveNfse && nota.chave) {
        await AppDataSource.getRepository(NFSE).update(nfse.id, {
          chaveNfse: nota.chave,
        });
      }

      const data = notaNacionalNoFormatoAbrasf(
        nota,
        nfse.status === "Cancelada",
      );
      const tomadorEndereco =
        data.CompNfse.Nfse.InfNfse.DeclaracaoPrestacaoServico
          .InfDeclaracaoPrestacaoServico.Tomador.Endereco;
      if (tomadorEndereco.CodigoMunicipio) {
        const municipio = await this.municipioIbge(
          tomadorEndereco.CodigoMunicipio,
        );
        tomadorEndereco.Cidade = municipio.nome;
        tomadorEndereco.Uf = municipio.uf || nfse.uf || "";
      }
      // XML original da NFS-e nacional: a tela monta o DANFSe a partir dele.
      const xml = new XMLSerializer().serializeToString(nota.elemento);
      return {
        status: "success",
        data,
        modelo: nfse.modelo,
        cancelada: nfse.status === "Cancelada",
        xml,
      };
    } catch (error: any) {
      return {
        status: "error",
        message: "Erro ao buscar detalhes da NFSE.",
        error: error?.message || error,
      };
    }
  }

  async verificaRps(
    rpsNumber: string | number,
    serie: string | number,
    tipo: string | number,
    ambiente: string,
  ) {
    try {
      const cnpj =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_CNPJ_TEST
          : process.env.MUNICIPIO_LOGIN;
      const inscricao =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_INCRICAO_TEST
          : process.env.MUNICIPIO_INCRICAO;

      const envioXml = this.xmlFactory.createConsultaNfseRpsEnvio(
        rpsNumber,
        String(serie),
        String(tipo),
        cnpj || "",
        inscricao || "",
      );
      const soapFinal = this.xmlFactory.createConsultaNfseSoap(
        envioXml,
        process.env.MUNICIPIO_LOGIN || "",
        process.env.MUNICIPIO_SENHA || "",
      );

      this.configureProvider(ambiente); // Ensure correct wsdl
      const response = await this.legacyProvider.sendSoapRequest(
        soapFinal,
        "ConsultarNfseServicoPrestadoEnvio",
        this.PASSWORD,
      );

      if (response && response.includes("<ns2:Codigo>E92</ns2:Codigo>"))
        return true;
      return false;
    } catch {
      return false;
    }
  }

  async cancelarNfse(req: Request, res: Response) {
    try {
      const { id, password, ambiente } = req.body;
      if (!Array.isArray(id)) {
        res.status(400).json({ error: "id must be an array" });
        return;
      }
      const motivo = motivoCancelamento(req.body.codigoMotivo, req.body.motivo);
      if ("erro" in motivo) {
        res.status(400).json({ error: motivo.erro });
        return;
      }
      this.PASSWORD = password;
      this.configureProvider(ambiente);

      const job = AppDataSource.getRepository(Jobs).create({
        name: "Cancelar Notas NFSe",
        description: "Notas Sendo Canceladas em Segundo Plano",
        status: "pendente",
        total: id.length,
        processados: 0,
      });
      await AppDataSource.getRepository(Jobs).save(job);

      this.processarCancelamentoNfseJob(job, id, password, ambiente, motivo);

      res.status(200).json({
        message: "Cancelamento em andamento!",
        job: job.id,
      });
    } catch {
      res.status(500).json({ error: "Internal Server Error" });
    }
  }

  async processarCancelamentoNfseJob(
    job: Jobs,
    ids: (string | number)[],
    password: string,
    ambiente: string,
    motivo?: MotivoCancelamento,
  ) {
    const responses: any[] = [];
    try {
      this.PASSWORD = password;
      this.configureProvider(ambiente);
      const nfseRepository = AppDataSource.getRepository(NFSE);

      await AppDataSource.getRepository(Jobs).update(job.id, {
        status: "processando",
        processados: 0,
        total: ids.length,
      });

      let contador = 0;

      for (const nfseId of ids) {
        contador++;
        await AppDataSource.getRepository(Jobs).update(job.id, {
          processados: contador,
        });

        try {
          const nfseEntity = await nfseRepository.findOne({
            where: { id: Number(nfseId), ambiente },
          });

          if (!nfseEntity) {
            responses.push({
              id: nfseId,
              success: false,
              error: "NFShe not found",
            });
            continue;
          }

          if (
            nfseEntity.modelo === "nacional" ||
            nfseEntity.modelo === "sefin"
          ) {
            responses.push(
              await this.cancelarNfseNacional(
                nfseEntity,
                password,
                ambiente,
                motivo,
              ),
            );
            continue;
          }

          // Notas antigas (ABRASF): cancelamento pelo web service antigo.
          const rps = nfseEntity.numeroRps;

          const nfseNumber = await this.setNfseNumber(
            rps,
            nfseEntity?.serieRps || "1",
            nfseEntity?.tipoRps || "1",
            ambiente,
          );
          if (!nfseNumber)
            throw new Error("NFSe Number not found for RPS " + rps);

          const cnpj =
            ambiente === "homologacao"
              ? process.env.MUNICIPIO_CNPJ_TEST
              : process.env.MUNICIPIO_LOGIN;
          const inscricao =
            ambiente === "homologacao"
              ? process.env.MUNICIPIO_INCRICAO_TEST
              : process.env.MUNICIPIO_INCRICAO;

          const pedidoXml = this.xmlFactory.createPedidoCancelamentoXml(
            nfseNumber,
            cnpj || "",
            inscricao || "",
            "3503406",
          );
          const envioXml = `<CancelarNfseEnvio xmlns="http://www.abrasf.org.br/nfse.xsd">${pedidoXml}</CancelarNfseEnvio>`;

          const envioXmlAssinado = this.legacyProvider.assinarXml(
            envioXml,
            "InfPedidoCancelamento",
            password,
          );

          const soapFinal = this.xmlFactory.createCancelamentoSoap(
            envioXmlAssinado,
            process.env.MUNICIPIO_LOGIN || "",
            process.env.MUNICIPIO_SENHA || "",
          );

          let soapToSend = soapFinal;

          const response = await this.legacyProvider.sendSoapRequest(
            soapToSend,
            "ConsultarNfseServicoPrestadoEnvio",
            password,
          );

          const result = await parseStringPromise(response, {
            explicitArray: false,
          });

          const soapBody =
            result["soap:Envelope"]?.["soap:Body"] || result["soapenv:Body"];
          const cancelarResp =
            soapBody?.["ns3:cancelarNfseResponse"] ||
            soapBody?.["cancelarNfseResponse"] ||
            soapBody?.["CancelarNfseResposta"];
          const respostaInterna =
            cancelarResp?.["ns2:CancelarNfseResposta"] ||
            cancelarResp?.["CancelarNfseResposta"];

          // Se tiver ListaMensagemRetorno, é erro!
          if (
            respostaInterna &&
            (respostaInterna["ns2:ListaMensagemRetorno"] ||
              respostaInterna["ListaMensagemRetorno"])
          ) {
            const erroMsg =
              respostaInterna["ns2:ListaMensagemRetorno"]?.[
                "ns2:MensagemRetorno"
              ] || respostaInterna["ListaMensagemRetorno"]?.["MensagemRetorno"];

            console.error("ERRO AO CANCELAR NFSe " + nfseId + ":", erroMsg);

            // Adiciona ao array de responses para que o finally possa avaliar corretamente
            responses.push({
              id: nfseId,
              success: false,
              error: "Prefeitura rejeitou o cancelamento",
              detalhes: erroMsg,
            });

            // Continua para processar os próximos itens
            continue;
          }

          nfseEntity.status = "Cancelada";
          await nfseRepository.save(nfseEntity);

          console.log(response);

          responses.push({ id: nfseId, success: true, response: response });
        } catch (error) {
          responses.push({ id: nfseId, success: false, error });
        }
      }
    } catch (e) {
      console.log(e);
    } finally {
      // --- DEBUG: Log para rastrear o problema ---
      // console.log("=== FINALIZANDO JOB DE CANCELAMENTO ===");
      // console.log("Job ID:", job.id);
      // console.log("Total de respostas:", responses.length);
      // console.log("Respostas:", JSON.stringify(responses, null, 2));

      // Verifica se algum item do array tem success: false
      const teveErro = responses.some((item) => item.success === false);

      // console.log("Teve erro?", teveErro);
      // console.log("Status final:", teveErro ? "erro" : "concluido");

      await AppDataSource.getRepository(Jobs).update(job.id, {
        status: teveErro ? "erro" : "concluido",
        resultado: responses || [],
      });

      return responses;

      console.log("=== JOB DE CANCELAMENTO ATUALIZADO ===");
    }
  }

  /**
   * Cancelamento na NFS-e Nacional: evento 101101 sobre a chave de acesso.
   * Nota sem chave guardada tem a chave buscada antes pela consulta da DPS.
   */
  private async cancelarNfseNacional(
    nfseEntity: NFSE,
    password: string,
    ambiente: string,
    motivo?: MotivoCancelamento,
  ): Promise<any> {
    const nfseRepository = AppDataSource.getRepository(NFSE);
    const { cnpj, inscricao } = this.prestadorDoAmbiente(ambiente);

    let chave = nfseEntity.chaveNfse;
    if (!chave) {
      const detalhes = await this.BuscarNfseNacionalDetalhes(
        nfseEntity,
        ambiente,
      );
      chave =
        detalhes?.data?.CompNfse?.Nfse?.InfNfse?.CodigoVerificacao || null;
      if (!chave) {
        return {
          id: nfseEntity.id,
          success: false,
          error: "Chave da NFS-e não encontrada",
          detalhes: detalhes?.message,
        };
      }
    }

    const envio = await this.enviarCancelamentoNacional(
      chave,
      password,
      ambiente,
      nfseEntity.modelo === "nacional" ? "fiorilli" : "sefin",
      motivo,
    );

    if (!envio.ok) {
      console.error(
        "ERRO AO CANCELAR NFSe " + nfseEntity.id + ":",
        envio.error,
      );
      return {
        id: nfseEntity.id,
        success: false,
        error: "Prefeitura rejeitou o cancelamento",
        detalhes: envio.detalhes ?? envio.error,
      };
    }

    nfseEntity.status = "Cancelada";
    nfseEntity.chaveNfse = chave;
    await nfseRepository.save(nfseEntity);

    return { id: nfseEntity.id, success: true, response: envio.response };
  }

  /**
   * Monta, assina e envia o evento de cancelamento (101101) de uma NFS-e
   * nacional. Só fala com a prefeitura: quem chama decide o que gravar.
   */
  private async enviarCancelamentoNacional(
    chave: string,
    password: string,
    ambiente: string,
    /** "sefin": nota da API nacional; "fiorilli": nota de antes de 01/10/2026. */
    via: "sefin" | "fiorilli" = "sefin",
    motivo?: MotivoCancelamento,
  ): Promise<{
    ok: boolean;
    error?: string;
    detalhes?: any;
    response?: string;
  }> {
    if (via === "sefin") {
      // API nacional: o pedido vai sem envelope, assinado em infPedReg.
      const { cnpj } = this.prestadorEmissao();
      const pedido = this.nacionalXml.createPedRegEventoCancelamento({
        ambiente,
        chaveNfse: chave,
        cnpjAutor: cnpj,
        codigoMotivo: motivo?.codigo,
        motivo: motivo?.descricao,
      });
      const assinado = this.fiorilliProvider.assinarXml(
        pedido,
        "infPedReg",
        password,
      );
      const r = await this.sefin.registrarEvento(chave, assinado, password);
      if (!r.ok) {
        return {
          ok: false,
          error: r.erros
            .map((e) => [e.codigo, e.mensagem].filter(Boolean).join(" - "))
            .join(" | "),
          detalhes: r.erros.map((e) => ({
            Codigo: e.codigo,
            Mensagem: e.mensagem,
            Correcao: e.correcao,
          })),
          response: JSON.stringify(r.bruto ?? {}),
        };
      }
      return { ok: true, response: r.xml || JSON.stringify(r.bruto ?? {}) };
    }

    const { cnpj, inscricao } = this.prestadorDoAmbiente(ambiente);

    const pedido = this.nacionalXml.createPedidoCancelamentoXml({
      ambiente,
      chaveNfse: chave,
      cnpjAutor: cnpj,
      inscricaoMunicipal: inscricao,
      codigoMotivo: motivo?.codigo,
      motivo: motivo?.descricao,
    });
    const pedidoAssinado = this.fiorilliProvider.assinarXml(
      pedido,
      "infPedReg",
      password,
    );
    const soapXml = this.nacionalXml.createCancelamentoSoap(pedidoAssinado);

    let response: string;
    try {
      response = await this.fiorilliProvider.sendSoapRequest(
        soapXml,
        ACAO_NACIONAL.cancelar,
        password,
      );
    } catch (err: any) {
      if (!err?.response?.data) {
        return {
          ok: false,
          error: err?.message || "Erro ao enviar o cancelamento",
        };
      }
      response = String(err.response.data);
    }

    const mensagens = lerMensagens(response);
    const status = lerStatus(response);
    const recebido = /CancelarNFSeResposta/.test(response);
    const confirmado = /sucesso|cancelad|homologad|^100$|^1$/i.test(status);

    if (!recebido || (mensagens.length > 0 && !confirmado)) {
      return {
        ok: false,
        error:
          resumoMensagens(mensagens) || "Prefeitura rejeitou o cancelamento",
        detalhes: mensagens.length
          ? mensagens.map((m) => ({
              Codigo: m.codigo,
              Mensagem: m.mensagem,
              Correcao: m.correcao,
            }))
          : String(response).slice(0, 2000),
        response,
      };
    }

    return { ok: true, response };
  }

  /**
   * Cancela uma NFS-e nacional a partir da chave, sem depender de a nota ter
   * ficado gravada na tabela `nfse`. Se o registro existir, ele é marcado
   * como cancelado.
   */
  public async cancelarNfsePorChave(
    chave: string,
    password: string,
    ambiente: string,
  ): Promise<{ ok: boolean; error?: string; detalhes?: any }> {
    const limpa = String(chave || "").replace(/\D/g, "");
    if (!limpa) return { ok: false, error: "Chave da NFS-e não informada." };

    this.PASSWORD = password;
    this.configureProvider(ambiente);

    // Nota de antes de 01/10/2026 (emitida pela Fiorilli) cancela por lá;
    // as demais, inclusive as que não ficaram gravadas, pela API nacional.
    const repo = AppDataSource.getRepository(NFSE);
    const registro = await repo.findOne({ where: { chaveNfse: limpa } });
    const via = registro?.modelo === "nacional" ? "fiorilli" : "sefin";

    const envio = await this.enviarCancelamentoNacional(
      limpa,
      password,
      ambiente,
      via,
    );
    if (!envio.ok)
      return { ok: false, error: envio.error, detalhes: envio.detalhes };

    if (registro) {
      registro.status = "Cancelada";
      await repo.save(registro);
    }

    return { ok: true };
  }

  /**
   * Último RPS gravado no ambiente, para o campo das telas de emissão vir
   * preenchido: repetir um número que já saiu faz a API recusar (E0014).
   */
  public ultimoRps = async (req: Request, res: Response) => {
    try {
      const ambiente = String(req.query.ambiente || "producao");
      const ultima = await AppDataSource.getRepository(NFSE).findOne({
        where: { ambiente },
        order: { numeroRps: "DESC" },
      });
      res.status(200).json({ ultimoRps: ultima?.numeroRps ?? null });
    } catch (error: any) {
      res.status(500).json({ error: "Erro ao consultar o último RPS." });
    }
  };

  async setPassword(req: Request, res: Response) {
    const { password } = req.body;
    this.PASSWORD = password;
    res.status(200).json({ error: "Sucesso" });
  }

  async setNfseNumber(
    rpsNumber: string | number,
    serie: string | number = "1",
    tipo: string | number = "1",
    ambiente: string,
  ) {
    try {
      console.log(rpsNumber);

      const cnpj =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_CNPJ_TEST
          : process.env.MUNICIPIO_LOGIN;
      const inscricao =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_INCRICAO_TEST
          : process.env.MUNICIPIO_INCRICAO;

      const envioXml = this.xmlFactory.createConsultaNfseRpsEnvio(
        rpsNumber,
        String(serie),
        String(tipo),
        cnpj || "",
        inscricao || "",
      );
      const soapFinal = this.xmlFactory.createConsultaNfseSoap(
        envioXml,
        process.env.MUNICIPIO_LOGIN || "",
        process.env.MUNICIPIO_SENHA || "",
      );

      this.configureProvider(ambiente);
      const response = await this.legacyProvider.sendSoapRequest(
        soapFinal,
        "ConsultarNfseServicoPrestadoEnvio",
        this.PASSWORD,
      );

      console.log(response);

      console.log("Setado Status NFSE: RPS: " + rpsNumber);

      const parsed = await parseStringPromise(response, {
        explicitArray: false,
      });

      const compNfse =
        parsed?.["soap:Envelope"]?.["soap:Body"]?.[
          "ns3:consultarNfsePorRpsResponse"
        ]?.["ns2:ConsultarNfseRpsResposta"]?.["ns2:CompNfse"];

      // If CompNfse is array (multiple results?), take first
      const nfseNode = Array.isArray(compNfse) ? compNfse[0] : compNfse;

      const numeroNfse =
        nfseNode?.["ns2:Nfse"]?.["ns2:InfNfse"]?.["ns2:Numero"];

      if (numeroNfse) return numeroNfse;
      return null;
    } catch (error) {
      return error;
    }
  }

  async setNfseStatus(
    rpsNumber: string | number,
    serie: string | number = "1",
    tipo: string | number = "1",
    ambiente: string,
  ) {
    try {
      const cnpj =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_CNPJ_TEST
          : process.env.MUNICIPIO_LOGIN;
      const inscricao =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_INCRICAO_TEST
          : process.env.MUNICIPIO_INCRICAO;

      const envioXml = this.xmlFactory.createConsultaNfseRpsEnvio(
        rpsNumber,
        String(serie),
        String(tipo),
        cnpj || "",
        inscricao || "",
      );
      const soapFinal = this.xmlFactory.createConsultaNfseSoap(
        envioXml,
        process.env.MUNICIPIO_LOGIN || "",
        process.env.MUNICIPIO_SENHA || "",
      );

      this.configureProvider(ambiente);
      const response = await this.legacyProvider.sendSoapRequest(
        soapFinal,
        "ConsultarNfseServicoPrestadoEnvio",
        this.PASSWORD,
      );

      if (response.includes('<ns2:NfseCancelamento versao="2.0">')) return true;
      return false;
    } catch {
      return false;
    }
  }

  async BuscarNSFE(req: Request, res: Response) {
    try {
      const { cpf, filters, dateFilter, ambiente, status, numeroNfse } =
        req.body;
      const w: any = {};
      if (cpf) w.cpf_cnpj = Like(`%${cpf}%`);
      if (filters) {
        const { plano, vencimento, cli_ativado, nova_nfe } = filters;
        if (plano?.length) w.plano = In(plano);
        if (vencimento?.length) w.venc = In(vencimento);
        if (cli_ativado?.length) w.cli_ativado = In(["s"]);
        if (nova_nfe?.length) w.tags = In(nova_nfe);
      }
      const ClientRepository = MkauthSource.getRepository(ClientesEntities);
      const clientesResponse = await ClientRepository.find({
        where: w,
        select: { login: true, cpf_cnpj: true, cli_ativado: true },
      });
      const startDate = dateFilter
        ? moment(dateFilter.start).startOf("day").format("YYYY-MM-DD HH:mm:ss")
        : moment().startOf("month").format("YYYY-MM-DD HH:mm:ss");

      const endDate = dateFilter
        ? moment(dateFilter.end).endOf("day").format("YYYY-MM-DD HH:mm:ss")
        : moment().endOf("month").format("YYYY-MM-DD HH:mm:ss");

      console.log(startDate, endDate);

      const numeroNfseStr = (numeroNfse ?? "").toString().trim();

      const nfseData = AppDataSource.getRepository(NFSE);
      const nfseResponse = await nfseData.find({
        where: {
          login: In(clientesResponse.map((c) => c.login)),
          timestamp: Between(startDate, endDate) as any,
          ambiente: ambiente,
          status: status,
          ...(numeroNfseStr
            ? {
                numeroNfe: Raw(
                  (alias) => `CAST(${alias} AS CHAR) LIKE :nfseNum`,
                  { nfseNum: `%${numeroNfseStr}%` },
                ),
              }
            : {}),
        },
        order: { id: "DESC" },
      });
      // Uma linha por nota. Antes as notas de um mesmo cliente vinham juntas
      // numa linha só ("1263, 1262"), o que quebrava a seleção, a impressão,
      // o cancelamento e a data na tela.
      const clientePorLogin = new Map(
        clientesResponse.map((c) => [c.login, c]),
      );
      // Notas de licença de software: o tomador não é cliente do MKAuth (a
      // nota fica com login "LICENCA-<id>"), então vêm por uma busca à parte.
      // Filtros que só existem no MKAuth (plano, vencimento...) as excluem.
      const soFiltroDeCliente =
        filters &&
        ["plano", "vencimento", "cli_ativado", "nova_nfe"].some(
          (k) => filters[k]?.length,
        );
      const notasLicenca = soFiltroDeCliente
        ? []
        : await nfseData.find({
            where: {
              login: Like("LICENCA-%"),
              timestamp: Between(startDate, endDate) as any,
              ambiente: ambiente,
              status: status,
              ...(cpf ? { cpfTomador: Like(`%${cpf}%`) } : {}),
              ...(numeroNfseStr
                ? {
                    numeroNfe: Raw(
                      (alias) => `CAST(${alias} AS CHAR) LIKE :nfseNum`,
                      { nfseNum: `%${numeroNfseStr}%` },
                    ),
                  }
                : {}),
            },
          });

      const linhas = [
        ...nfseResponse
          .filter((nf) => clientePorLogin.has(nf.login))
          .map((nf) => ({ cliente: clientePorLogin.get(nf.login)!, nf })),
        ...notasLicenca.map((nf) => ({
          cliente: {
            login: nf.login,
            cpf_cnpj: nf.cpfTomador,
            cli_ativado: "s",
            licenca: true,
            nome: nf.razaoSocialTomador,
          },
          nf,
        })),
      ]
        .map(({ cliente, nf }) => ({
          ...cliente,
          nfse: {
            id: nf.id,
            login: nf.login,
            numero_rps: nf.numeroRps,
            serie_rps: nf.serieRps,
            tipo_rps: nf.tipoRps,
            data_emissao: moment
              .tz(nf.dataEmissao, "America/Sao_Paulo")
              .format("DD/MM/YYYY"),
            competencia: moment
              .tz(nf.competencia, "America/Sao_Paulo")
              .format("DD/MM/YYYY"),
            valor_servico: nf.valorServico,
            aliquota: nf.aliquota,
            iss_retido: nf.issRetido,
            responsavel_retecao: nf.responsavelRetencao,
            item_lista_servico: nf.itemListaServico,
            discriminacao: nf.discriminacao,
            codigo_municipio: nf.codigoMunicipio,
            exigibilidade_iss: nf.exigibilidadeIss,
            cnpj_prestador: nf.cnpjPrestador,
            inscricao_municipal_prestador: nf.inscricaoMunicipalPrestador,
            cpf_tomador: nf.cpfTomador,
            razao_social_tomador: nf.razaoSocialTomador,
            endereco_tomador: nf.enderecoTomador,
            numero_endereco: nf.numeroEndereco,
            complemento: nf.complemento,
            bairro: nf.bairro,
            uf: nf.uf,
            cep: nf.cep,
            telefone_tomador: nf.telefoneTomador,
            email_tomador: nf.emailTomador,
            optante_simples_nacional: nf.optanteSimplesNacional,
            incentivo_fiscal: nf.incentivoFiscal,
            status: nf.status,
            numeroNfse: nf.numeroNfe,
            timestamp: nf.timestamp,
            modelo: nf.modelo,
            chave_nfse: nf.chaveNfse,
          },
        }))
        .sort((a, b) => b.nfse.id - a.nfse.id);
      res.status(200).json(linhas);
    } catch {
      res.status(500).json({ error: "Internal Server Error" });
    }
  }

  async BuscarNSFEDetalhes(
    rpsNumber: string | number,
    serie: string | number,
    tipo: string | number,
    ambiente: string,
    retryCount: number = 0,
  ): Promise<any> {
    try {
      const cnpj =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_CNPJ_TEST
          : process.env.MUNICIPIO_LOGIN;
      const inscricao =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_INCRICAO_TEST
          : process.env.MUNICIPIO_INCRICAO;

      this.configureProvider(ambiente);

      const envioXml = this.xmlFactory.createConsultaNfseRpsEnvio(
        rpsNumber,
        String(serie),
        String(tipo),
        cnpj || "",
        inscricao || "",
      );
      const soapFinal = this.xmlFactory.createConsultaNfseSoap(
        envioXml,
        process.env.MUNICIPIO_LOGIN || "",
        process.env.MUNICIPIO_SENHA || "",
      );

      const response = await this.legacyProvider.sendSoapRequest(
        soapFinal,
        "ConsultarNfseServicoPrestadoEnvio",
        this.PASSWORD,
      );

      // Check for E92 - RPS not converted
      // if (response && response.includes("<ns2:Codigo>E92</ns2:Codigo>")) {
      //   console.log(
      //     `[BuscarNSFEDetalhes] RPS ${rpsNumber} ainda não convertido (E92). Tentativa ${
      //       retryCount + 1
      //     }/10. Aguardando...`
      //   );
      //   // if (retryCount < 10) {
      //   //   await new Promise((resolve) => setTimeout(resolve, 3000));
      //   //   return this.BuscarNSFEDetalhes(
      //   //     rpsNumber,
      //   //     serie,
      //   //     tipo,
      //   //     retryCount + 1
      //   //   );
      //   // }
      // }

      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(response, "text/xml");
      const nfseNodes = xmlDoc.getElementsByTagName("ns2:CompNfse");
      if (nfseNodes.length > 0) {
        const nfseNode = nfseNodes[0];
        const extractedData: Record<string, any> = {};
        const extractChildren = (node: Element) => {
          const r: Record<string, any> = {};
          for (let i = 0; i < node.childNodes.length; i++) {
            const c = node.childNodes[i];
            if (c.nodeType === 1) {
              const el = c as Element;
              const k = el.localName;
              const txt = el.textContent?.trim() || "";
              if (
                el.childNodes.length > 0 &&
                Array.from(el.childNodes).some((a) => a.nodeType === 1)
              )
                r[k] = extractChildren(el);
              else r[k] = txt;
            }
          }
          return r;
        };
        extractedData[nfseNode.localName] = extractChildren(nfseNode);
        const uf =
          extractedData.CompNfse?.Nfse?.InfNfse?.DeclaracaoPrestacaoServico
            ?.InfDeclaracaoPrestacaoServico?.Tomador?.Endereco?.CodigoMunicipio;
        if (uf) {
          const municipio = await this.municipioIbge(uf);
          extractedData.CompNfse.Nfse.InfNfse.DeclaracaoPrestacaoServico.InfDeclaracaoPrestacaoServico.Tomador.Endereco.Cidade =
            municipio.nome;
        }
        // XML da nota para o ZIP. Não vai em `xml`: a tela usa esse campo para
        // escolher o DANFSe nacional na impressão.
        const xmlAbrasf = new XMLSerializer().serializeToString(nfseNode);
        return { status: "success", data: extractedData, xmlAbrasf };
      } else {
        return {
          status: "error",
          message: "InfNfse element not found in XML.",
        };
      }
    } catch (error) {
      return {
        status: "error",
        message: "Erro ao buscar detalhes da NFSE.",
        error,
      };
    }
  }

  async getLastNfseNumber(
    lastNfe: number,
    ambiente: string = "producao",
  ): Promise<{ nextNfseNumber: number; nextRpsNumber: number }> {
    try {
      this.configureProvider(ambiente);

      const cnpj =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_CNPJ_TEST
          : process.env.MUNICIPIO_LOGIN;
      const inscricao =
        ambiente === "homologacao"
          ? process.env.MUNICIPIO_INCRICAO_TEST
          : process.env.MUNICIPIO_INCRICAO;

      const envioXml =
        this.xmlFactory.createConsultarNfseServicoPrestadoPorNumeroEnvio(
          cnpj || "",
          inscricao || "",
          lastNfe,
        );

      const soapXml = this.xmlFactory.createConsultarNfseServicoPrestadoSoap(
        envioXml,
        process.env.MUNICIPIO_LOGIN || "",
        process.env.MUNICIPIO_SENHA || "",
      );

      console.log("SOAP Request getLastNfseNumber:", soapXml);

      const response = await this.legacyProvider.sendSoapRequest(
        soapXml,
        "ConsultarNfseServicoPrestadoEnvio", // Action per doc
        this.PASSWORD,
      );

      const parsed = await parseStringPromise(response, {
        explicitArray: false,
      });

      const listaMensagem =
        parsed?.["soap:Envelope"]?.["soap:Body"]?.[
          "ns3:consultarNfseServicoPrestadoResponse"
        ]?.["ns2:ConsultarNfseServicoPrestadoResposta"]?.[
          "ns2:ListaMensagemRetorno"
        ];

      if (listaMensagem) {
        console.log(
          "Mensagem Retorno getLastNfseNumber:",
          JSON.stringify(listaMensagem),
        );
      }

      const compNfse =
        parsed?.["soap:Envelope"]?.["soap:Body"]?.[
          "ns3:consultarNfseServicoPrestadoResponse"
        ]?.["ns2:ConsultarNfseServicoPrestadoResposta"]?.["ns2:ListaNfse"]?.[
          "ns2:CompNfse"
        ];

      if (!compNfse) {
        console.log("Nenhuma NFSe encontrada. Retornando 1.");
        return { nextNfseNumber: 1, nextRpsNumber: 1 };
      }

      const lista = Array.isArray(compNfse) ? compNfse : [compNfse];
      console.log("getLastNfseNumber items:", JSON.stringify(lista));

      let foundNextNfse = null;
      let foundNextRps = null;

      for (const item of lista) {
        const nfseNum = item?.["ns2:Nfse"]?.["ns2:InfNfse"]?.["ns2:Numero"];
        const rpsObj =
          item?.["ns2:Nfse"]?.["ns2:InfNfse"]?.[
            "ns2:DeclaracaoPrestacaoServico"
          ]?.["ns2:InfDeclaracaoPrestacaoServico"]?.["ns2:Rps"]?.[
            "ns2:IdentificacaoRps"
          ];

        const rpsNum = rpsObj?.["ns2:Numero"];
        const rpsSerie = rpsObj?.["ns2:Serie"];

        console.log(
          `Checking item: NFSe=${nfseNum}, RPS=${rpsNum}, Serie=${rpsSerie}`,
        );

        if (nfseNum && Number(nfseNum) === lastNfe) {
          console.log(
            `NFSe ${lastNfe} encontrada. RPS vinculado: ${rpsNum} (Serie: ${rpsSerie}).`,
          );
          // Preferentially update if we find a match, but keep looking (or break if unique)
          // Assuming we want the one matching our current series logic?
          foundNextNfse = lastNfe + 1;
          foundNextRps = Number(rpsNum) + 1;
        }
      }

      if (foundNextNfse && foundNextRps) {
        console.log(
          `Retornando: NextNFe=${foundNextNfse}, NextRPS=${foundNextRps}`,
        );
        return {
          nextNfseNumber: foundNextNfse,
          nextRpsNumber: foundNextRps,
        };
      }

      console.log(
        `NFSe ${lastNfe} não encontrada explicitamente. Retornando fallback: ${
          lastNfe + 1
        }`,
      );
      return { nextNfseNumber: lastNfe + 1, nextRpsNumber: 1 };
    } catch (error) {
      console.error("Erro ao buscar último número de RPS:", error);
      return { nextNfseNumber: 1, nextRpsNumber: 1 };
    }
  }

  removerAcentos(texto: any): string {
    if (!texto) return "";
    return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  /**
   * Notas já emitidas (não canceladas) no ambiente informado, como chaves
   * "LOGIN|AAAA-MM" da competência. É o que liga a nota ao cliente/mês para
   * as telas de emissão mostrarem só o que ainda falta gerar.
   *
   * `servicosAdicionais` separa os dois tipos: a nota de serviços adicionais
   * (WatchTV/câmeras) não conta como a nota da mensalidade, e vice-versa.
   */
  private async notasEmitidasPorMes(opts: {
    logins: string[];
    inicio: Date;
    fim: Date;
    ambiente: string;
    servicosAdicionais: boolean;
  }): Promise<Set<string>> {
    if (!opts.logins.length) return new Set();
    const prefixo = "Servicos adicionais%";
    const notas = await AppDataSource.getRepository(NFSE).find({
      where: {
        login: In(opts.logins),
        ambiente: opts.ambiente === "homologacao" ? "homologacao" : "producao",
        status: Not("Cancelada"),
        competencia: Between(opts.inicio, opts.fim),
        discriminacao: opts.servicosAdicionais
          ? Like(prefixo)
          : Not(Like(prefixo)),
      },
      select: { login: true, competencia: true },
    });
    return new Set(
      notas.map((n) => `${chaveLogin(n.login)}|${mesAno(n.competencia)}`),
    );
  }

  /**
   * Notas já emitidas (não canceladas, fora as de serviços adicionais) para
   * a tela de emissão por fatura:
   *
   * - `faturas`: ids das faturas que já têm nota (coluna id_fatura).
   * - `mesesMensalidade`: "LOGIN|AAAA-MM" em que já saiu a nota da
   *   mensalidade. Uma por cliente por mês, como sempre foi; a nota de um
   *   serviço avulso não conta aqui.
   * - `mesesSemFatura`: notas antigas ou avulsas, sem id_fatura. Não dá para
   *   saber de qual fatura vieram, então continuam tirando o mês inteiro do
   *   cliente da lista, para nunca sair nota repetida.
   */
  private async notasDasFaturas(opts: {
    logins: string[];
    inicio: Date;
    fim: Date;
    ambiente: string;
  }): Promise<{
    faturas: Set<number>;
    mesesMensalidade: Set<string>;
    mesesSemFatura: Set<string>;
  }> {
    const emitidas = {
      faturas: new Set<number>(),
      mesesMensalidade: new Set<string>(),
      mesesSemFatura: new Set<string>(),
    };
    if (!opts.logins.length) return emitidas;

    const notas = await AppDataSource.getRepository(NFSE).find({
      where: {
        login: In(opts.logins),
        ambiente: opts.ambiente === "homologacao" ? "homologacao" : "producao",
        status: Not("Cancelada"),
        competencia: Between(opts.inicio, opts.fim),
        discriminacao: Not(Like("Servicos adicionais%")),
      },
      select: { login: true, competencia: true, idFatura: true },
    });

    // Tipo da fatura de cada nota: só a de serviço fica fora da regra
    // "uma nota de mensalidade por mês".
    const ids = [
      ...new Set(notas.map((n) => Number(n.idFatura)).filter((id) => id > 0)),
    ];
    const tipoPorFatura = new Map<number, string>();
    if (ids.length) {
      const faturas = await MkauthSource.getRepository(Faturas).find({
        where: { id: In(ids) },
        select: { id: true, tipo: true },
      });
      for (const f of faturas) tipoPorFatura.set(Number(f.id), f.tipo);
    }

    for (const n of notas) {
      const chave = `${chaveLogin(n.login)}|${mesAno(n.competencia)}`;
      const idFatura = Number(n.idFatura);
      if (idFatura > 0) {
        emitidas.faturas.add(idFatura);
        if (tipoPorFatura.get(idFatura) !== "servicos") {
          emitidas.mesesMensalidade.add(chave);
        }
      } else {
        emitidas.mesesSemFatura.add(chave);
        emitidas.mesesMensalidade.add(chave);
      }
    }
    return emitidas;
  }

  async BuscarClientes(req: Request, res: Response) {
    const { cpf, filters, dateFilter, ambiente } = req.body;
    const ClientRepository = MkauthSource.getRepository(ClientesEntities);
    const w: any = {};
    let servicosFilter: string[] = ["mensalidade"];
    if (cpf) w.cpf_cnpj = Like(`%${cpf}%`);
    if (filters) {
      let { plano, vencimento, cli_ativado, SCM, servicos } = filters;
      if (plano?.length) w.plano = In(plano);
      if (vencimento?.length) w.venc = In(vencimento);
      if (cli_ativado?.length) w.cli_ativado = In(["s"]);
      if (SCM?.length) {
        w.vendedor = In(SCM);
      } else {
        w.vendedor = In(["SVA"]);
      }
      if (servicos?.length) servicosFilter = servicos;
    }
    try {
      const clientesResponse = await ClientRepository.find({
        where: w,
        select: {
          login: true,
          cpf_cnpj: true,
          cli_ativado: true,
          desconto: true,
        },
        order: { id: "DESC" },
      });
      const faturasData = MkauthSource.getRepository(Faturas);
      const now = new Date();
      const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      const startDate = dateFilter
        ? new Date(dateFilter.start)
        : firstDayOfMonth;
      const endDate = dateFilter ? new Date(dateFilter.end) : lastDayOfMonth;
      startDate.setHours(startDate.getHours() + 3);
      endDate.setHours(endDate.getHours() + 3);
      const faturasResponse = await faturasData.find({
        where: {
          login: In(clientesResponse.map((c) => c.login)),
          datavenc: Between(startDate, endDate),
          datadel: IsNull(),
          tipo: In(servicosFilter),
        },
        select: {
          id: true,
          login: true,
          datavenc: true,
          tipo: true,
          valor: true,
          status: true,
        },
        order: { id: "DESC" },
      });
      // Uma linha por fatura. Antes as faturas de um mesmo cliente vinham
      // juntas ("123, 124"), e a seleção mandava um título inválido para a
      // geração da nota.
      const clientePorLogin = new Map(
        clientesResponse.map((c) => [c.login, c]),
      );

      // Tira da lista o que já tem nota (a nota grava o vencimento da fatura
      // como competência). Ver notasDasFaturas para as regras.
      const inicioMes = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
      const fimMes = new Date(endDate.getFullYear(), endDate.getMonth() + 1, 0);
      const emitidas = await this.notasDasFaturas({
        logins: [...new Set(faturasResponse.map((f) => f.login))],
        inicio: inicioMes,
        fim: fimMes,
        ambiente,
      });
      const jaTemNota = (f: Faturas) => {
        if (emitidas.faturas.has(Number(f.id))) return true;
        const chave = `${chaveLogin(f.login)}|${mesAno(f.datavenc)}`;
        return f.tipo === "servicos"
          ? emitidas.mesesSemFatura.has(chave)
          : emitidas.mesesMensalidade.has(chave);
      };

      const arr = faturasResponse
        .filter((f) => clientePorLogin.has(f.login))
        // Serviço avulso só tem nota depois de pago: a fatura nasce junto
        // com o pedido, antes do Pix.
        .filter((f) => f.tipo !== "servicos" || f.status === "pago")
        .filter((f) => !jaTemNota(f))
        .map((f) => {
          const cliente = clientePorLogin.get(f.login)!;
          // O desconto do cadastro é da mensalidade; taxa de serviço vai cheia
          // (o mesmo cálculo de prepareRpsData).
          const desconto = f.tipo === "servicos" ? 0 : cliente.desconto || 0;
          return {
            ...cliente,
            fatura: {
              titulo: f.id,
              login: f.login,
              datavenc: new Date(f.datavenc).toLocaleDateString("pt-BR"),
              tipo: f.tipo,
              valor: (Number(f.valor) - desconto).toFixed(2),
            },
          };
        })
        .sort((a, b) => Number(b.fatura.titulo) - Number(a.fatura.titulo));
      res.status(200).json(arr);
    } catch {
      res.status(500).json({ message: "Erro ao buscar clientes" });
    }
  }

  public async GerarNfseAvulsa(req: Request, res: Response) {
    try {
      const {
        login,
        valor,
        servico,
        descricao,
        password,
        nfeNumber,
        ambiente,
        ultimoRps,
      } = req.body;

      // A alíquota saiu da tela: no Simples sem retenção ela não vai para a
      // nota. Fica o padrão de sempre para o registro e para o percentual
      // aproximado de tributos.
      const aliquota =
        String(req.body.aliquota ?? "")
          .trim()
          .replace(",", ".") || "5.0000";

      if (!login || !valor || !servico || !password) {
        res.status(400).json({ error: "Dados incompletos" });
        return;
      }

      // A NFSE exige o RPS: o usuário informa o último usado e a nota sai com
      // o seguinte.
      const rpsNumber = proximoNumeroRps(ultimoRps);
      if (rpsNumber === null) {
        res
          .status(400)
          .json({ error: "Informe o último número de RPS usado." });
        return;
      }

      this.PASSWORD = password;
      this.configureProvider(ambiente);

      const ClientRepository = MkauthSource.getRepository(ClientesEntities);
      const ClientData = await ClientRepository.findOne({ where: { login } });

      if (!ClientData) {
        res.status(404).json({ error: "Cliente não encontrado" });
        return;
      }

      let nextNfseNumber = 0;
      let nextRpsNumber = 0;

      const NsfeData = AppDataSource.getRepository(NFSE); // Moved up for use in if (nfeNumber) block
      let currentRpsNumber = 0;
      let targetSeries = "1";

      // O RPS é sempre informado; o número da NFS-e vem da resposta da API
      // nacional (antes era deduzido consultando o ISSWeb pela última NF-e).
      currentRpsNumber = Number(rpsNumber);
      nextNfseNumber = Number(nfeNumber) > 0 ? Number(nfeNumber) + 1 : 0;

      const lastProd = await NsfeData.findOne({
        where: { serieRps: Not("wip99") },
        order: { id: "DESC" },
      });
      targetSeries = lastProd?.serieRps || "1";

      const ibgeId = await codigoIbgeDaCidade(ClientData?.cidade);

      const email =
        ClientData?.email && ClientData.email.trim() !== ""
          ? ClientData.email.trim()
          : "sememail@wiptelecom.com.br";

      // Prestador real nos dois ambientes (API nacional).
      const { cnpj: cnpjPrestador, inscricao: inscricaoPrestador } =
        this.prestadorEmissao();

      const dps = this.nacionalXml.createDpsXml({
        ambiente,
        serie: targetSeries,
        numero: currentRpsNumber,
        codigoMunicipio: codigoMunicipioEmissor(ambiente),
        prestador: {
          cnpj: cnpjPrestador || "",
          inscricaoMunicipal: inscricaoPrestador || "",
          optanteSimples: "1",
        },
        tomador: {
          cpfCnpj: ClientData?.cpf_cnpj || "",
          nome: this.removerAcentos(ClientData?.nome || ""),
          logradouro: this.removerAcentos(ClientData?.endereco || ""),
          numero: ClientData?.numero || "",
          complemento: this.removerAcentos(ClientData?.complemento || ""),
          bairro: this.removerAcentos(ClientData?.bairro || ""),
          codigoMunicipio: ibgeId,
          cep: ClientData?.cep?.replace(/[^0-9]/g, "") || "",
          telefone: ClientData?.celular?.replace(/[^0-9]/g, "") || "",
          email,
        },
        servico: {
          itemListaServico: servico,
          discriminacao: this.removerAcentos(descricao || "Servico Avulso"),
        },
        valores: {
          valorServicos: Number(valor),
          aliquota,
          issRetido: 2,
        },
      });

      let envio: Awaited<ReturnType<NFSEController["enviarDpsNacional"]>>;
      try {
        envio = await this.enviarDpsNacional([dps], password, ambiente);
      } catch (error: any) {
        console.error("Erro ao enviar a DPS:", error?.message || error);
        res.status(500).json({
          error: "Erro no Servidor SOAP",
          detalhes: error?.message || String(error),
        });
        return;
      }

      const resultado = envio.porDps.get(dps.id);
      const temSucesso = resultado?.nota;
      const temErro = resultado?.erros.length
        ? resultado.erros.map((m) => ({
            Codigo: m.codigo,
            Mensagem: m.mensagem,
            Correcao: m.correcao,
          }))
        : null;

      if (temSucesso) {
        const novoRegistro = NsfeData.create({
          login: login,
          numeroRps: currentRpsNumber,
          serieRps: targetSeries,
          tipoRps: 1,
          dataEmissao: new Date(),
          competencia: new Date(),
          valorServico: Number(valor),
          aliquota: Number(aliquota) || 0,
          issRetido: 2,
          responsavelRetencao: 1,
          itemListaServico: servico,
          discriminacao: descricao || "Serviço Avulso",
          codigoMunicipio: 0,
          exigibilidadeIss: 1,
          cnpjPrestador: cnpjPrestador || "",
          inscricaoMunicipalPrestador: inscricaoPrestador || "",
          cpfTomador: ClientData?.cpf_cnpj.replace(/[^0-9]/g, "") || "",
          razaoSocialTomador: ClientData?.nome || "",
          enderecoTomador: ClientData?.endereco || "",
          numeroEndereco: ClientData?.numero || "",
          complemento: ClientData?.complemento || undefined,
          bairro: ClientData?.bairro || "",
          uf: "SP",
          cep: ClientData?.cep.replace(/[^0-9]/g, "") || "",
          telefoneTomador:
            ClientData?.celular.replace(/[^0-9]/g, "") || undefined,
          emailTomador: email,
          optanteSimplesNacional: 1,
          incentivoFiscal: 2,
          ambiente: ambiente,
          status: "Ativa",
          numeroNfe: Number(temSucesso.numero) || nextNfseNumber,
          modelo: "sefin",
          chaveNfse: temSucesso.chave || null,
          idDps: dps.id,
        });
        await NsfeData.save(novoRegistro);
        res.status(200).json({
          message: "NFSE Gerada com Sucesso",
          detalhes: { numero: temSucesso.numero, chave: temSucesso.chave },
        });
      } else {
        res.status(400).json({
          error: "Erro ao gerar NFSE",
          detalhes: temErro || envio.responseXml.slice(0, 2000),
        });
      }
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Erro interno" });
    }
  }

  public BuscarClientesServicos = async (req: Request, res: Response) => {
    try {
      const { cpf, cidade, ativo, ambiente } = (req.body || {}) as {
        cpf?: string;
        cidade?: string;
        ativo?: string;
        ambiente?: string;
      };

      const params: any[] = [];
      const where: string[] = [];
      where.push(`${sqlTagServico("sc.nome")} IN ('STREAMER', 'CAMERA')`);
      if (cpf) {
        const cpfDigits = String(cpf).replace(/\D/g, "");
        if (cpfDigits) {
          where.push(
            "REPLACE(REPLACE(REPLACE(c.cpf_cnpj,'.',''),'-',''),'/','') LIKE ?",
          );
          params.push(`%${cpfDigits}%`);
        }
      }
      if (cidade) {
        where.push("UPPER(c.cidade) LIKE ?");
        params.push(`%${String(cidade).toUpperCase()}%`);
      }
      if (ativo === "s" || ativo === "n") {
        where.push("c.cli_ativado = ?");
        params.push(ativo);
      }

      const sql = `
        SELECT
          c.login,
          c.nome,
          c.email,
          c.cidade,
          c.cpf_cnpj,
          c.cli_ativado,
          SUM(CASE WHEN ${sqlTagServico("sc.nome")} = 'STREAMER' THEN 1 ELSE 0 END) AS qtd_streamer,
          SUM(CASE WHEN ${sqlTagServico("sc.nome")} = 'CAMERA'   THEN 1 ELSE 0 END) AS qtd_camera,
          SUM(CASE WHEN ${sqlTagServico("sc.nome")} = 'STREAMER' THEN sc.valor ELSE 0 END) AS valor_streamer,
          SUM(CASE WHEN ${sqlTagServico("sc.nome")} = 'CAMERA'   THEN sc.valor ELSE 0 END) AS valor_camera,
          SUM(sc.valor) AS valor_total
        FROM sis_sercontratos sc
        INNER JOIN sis_cliente c ON UPPER(TRIM(c.login)) = UPPER(TRIM(sc.login))
        WHERE ${where.join(" AND ")}
        GROUP BY c.login, c.nome, c.email, c.cidade, c.cpf_cnpj, c.cli_ativado
        ORDER BY c.nome ASC
      `;

      const todas = (await MkauthSource.query(sql, params)) as any[];

      // Serviço adicional é cobrado por mês: quem já tem a nota deste mês
      // (a emissão grava a data do dia como competência) sai da lista.
      const hoje = new Date();
      const jaEmitidas = await this.notasEmitidasPorMes({
        logins: todas.map((r) => r.login),
        inicio: new Date(hoje.getFullYear(), hoje.getMonth(), 1),
        fim: new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0),
        ambiente: ambiente ?? "producao",
        servicosAdicionais: true,
      });
      const rows = todas.filter(
        (r) => !jaEmitidas.has(`${chaveLogin(r.login)}|${mesAno(hoje)}`),
      );

      // Nome comercial completo de cada serviço, no lugar das tags cruas.
      const resumos = await buscarResumoCameras(rows.map((r) => r.login));
      const enriquecidas = rows.map((r) => {
        const qtdStreamer = Number(r.qtd_streamer || 0);
        const qtdCamera = Number(r.qtd_camera || 0);
        const valorStreamer = Number(r.valor_streamer || 0);
        const valorCamera = Number(r.valor_camera || 0);
        const resumo =
          resumos.get(
            String(r.login || "")
              .trim()
              .toUpperCase(),
          ) ?? null;
        return {
          ...r,
          nome_streamer:
            qtdStreamer > 0 ? nomeStreaming(valorStreamer / qtdStreamer) : null,
          nome_camera:
            qtdCamera > 0 ? nomeServicoCamera(resumo, valorCamera) : null,
        };
      });

      res.json(enriquecidas);
    } catch (error: any) {
      console.error("Erro BuscarClientesServicos:", error?.message);
      res.status(500).json({ error: "Erro ao buscar clientes." });
    }
  };

  /**
   * Emite uma NFS-e para um tomador informado por quem chama, sem depender do
   * cadastro do MKAuth.
   *
   * Serve para quem não é cliente de internet — hoje, as licenças de software.
   * O caminho é o mesmo das outras notas: monta a DPS, assina e envia pelo
   * web service nacional; só a origem dos dados do tomador muda.
   */
  public async emitirNfseParaTomador(opts: {
    /** Identificação da nota no sistema (vai na coluna `login`). */
    referencia: string;
    valor: number;
    /** Código do item da lista de serviços (ex.: 010501, licenciamento). */
    servico: string;
    descricao: string;
    password: string;
    ambiente: string;
    aliquota: string;
    numeroRps: number;
    serie?: string;
    tomador: {
      cpfCnpj: string;
      nome: string;
      logradouro?: string | null;
      numero?: string | null;
      complemento?: string | null;
      bairro?: string | null;
      codigoMunicipio?: string | null;
      cidade?: string | null;
      uf?: string | null;
      cep?: string | null;
      telefone?: string | null;
      email?: string | null;
    };
  }): Promise<{
    ok: boolean;
    error?: string;
    nfseId?: number;
    numero?: string;
    chave?: string;
    /** Nota emitida, mas com problema ao gravar do lado de cá. */
    aviso?: string;
  }> {
    const { ambiente, password } = opts;
    this.PASSWORD = password;
    this.configureProvider(ambiente);

    const { cnpj: cnpjPrestador, inscricao: inscricaoPrestador } =
      this.prestadorEmissao();

    const documento = String(opts.tomador.cpfCnpj || "").replace(/\D/g, "");
    if (documento.length !== 11 && documento.length !== 14) {
      return { ok: false, error: "CPF/CNPJ do tomador inválido." };
    }

    // Sem código IBGE informado, busca pela cidade; sem cidade, usa o do
    // prestador, que é o que o leiaute aceita como último recurso.
    const codigoMunicipio = /^\d{7}$/.test(
      String(opts.tomador.codigoMunicipio ?? ""),
    )
      ? String(opts.tomador.codigoMunicipio)
      : await codigoIbgeDaCidade(opts.tomador.cidade);

    const serie = opts.serie || (ambiente === "homologacao" ? "wip99" : "1");

    const dps = this.nacionalXml.createDpsXml({
      ambiente,
      serie,
      numero: opts.numeroRps,
      codigoMunicipio: codigoMunicipioEmissor(ambiente),
      prestador: {
        cnpj: cnpjPrestador,
        inscricaoMunicipal: inscricaoPrestador,
        // Optante do Simples nos dois ambientes: a API nacional confere com a
        // Receita, e o "nao optante" era do prestador de teste da Fiorilli.
        optanteSimples: "1",
      },
      tomador: {
        cpfCnpj: documento,
        nome: this.removerAcentos(opts.tomador.nome || ""),
        logradouro: this.removerAcentos(opts.tomador.logradouro || ""),
        numero: opts.tomador.numero || "",
        complemento: this.removerAcentos(opts.tomador.complemento || ""),
        bairro: this.removerAcentos(opts.tomador.bairro || ""),
        codigoMunicipio,
        cep: String(opts.tomador.cep || "").replace(/\D/g, ""),
        telefone: String(opts.tomador.telefone || "").replace(/\D/g, ""),
        email: opts.tomador.email || "",
      },
      servico: {
        itemListaServico: opts.servico,
        discriminacao: this.removerAcentos(opts.descricao || "Servico"),
      },
      valores: {
        valorServicos: Number(opts.valor),
        aliquota: Number(opts.aliquota || 0).toFixed(4),
        issRetido: 2,
      },
    });

    let envio: Awaited<ReturnType<NFSEController["enviarDpsNacional"]>>;
    try {
      envio = await this.enviarDpsNacional([dps], password, ambiente);
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }

    const resultado = envio.porDps.get(dps.id);
    if (!resultado?.nota) {
      return {
        ok: false,
        error: resultado?.erros.length
          ? resumoMensagens(resultado.erros)
          : envio.responseXml.slice(0, 1000),
      };
    }

    // Daqui em diante a nota JÁ EXISTE na prefeitura. Qualquer falha ao
    // gravar aqui não pode virar erro de emissão: quem chamou precisa saber o
    // número para não emitir a mesma nota de novo.
    const NsfeData = AppDataSource.getRepository(NFSE);
    const registro = NsfeData.create({
      login: opts.referencia.slice(0, 255),
      numeroRps: opts.numeroRps,
      serieRps: serie,
      tipoRps: 1,
      dataEmissao: new Date(),
      competencia: new Date(),
      valorServico: Number(opts.valor),
      aliquota: Number(opts.aliquota) || 0,
      issRetido: 2,
      responsavelRetencao: 1,
      itemListaServico: opts.servico,
      discriminacao: opts.descricao,
      codigoMunicipio: 0,
      exigibilidadeIss: 1,
      cnpjPrestador,
      inscricaoMunicipalPrestador: inscricaoPrestador,
      cpfTomador: documento,
      razaoSocialTomador: opts.tomador.nome || "",
      enderecoTomador: opts.tomador.logradouro || "",
      numeroEndereco: opts.tomador.numero || "",
      complemento: opts.tomador.complemento || undefined,
      bairro: opts.tomador.bairro || "",
      uf: opts.tomador.uf || "SP",
      cep: String(opts.tomador.cep || "").replace(/\D/g, ""),
      telefoneTomador:
        String(opts.tomador.telefone || "").replace(/\D/g, "") || undefined,
      emailTomador: opts.tomador.email || undefined,
      optanteSimplesNacional: 1,
      incentivoFiscal: 2,
      ambiente,
      status: "Ativa",
      numeroNfe: Number(resultado.nota.numero) || 0,
      modelo: "sefin",
      chaveNfse: resultado.nota.chave || null,
      idDps: dps.id,
    });

    let aviso: string | undefined;
    try {
      await NsfeData.save(registro);
    } catch (err: any) {
      aviso = `Nota ${resultado.nota.numero} emitida na prefeitura, mas não foi gravada na tabela nfse: ${err?.message || err}`;
      console.error("❌", aviso);
    }

    return {
      ok: true,
      nfseId: registro.id ?? undefined,
      numero: resultado.nota.numero,
      chave: resultado.nota.chave,
      aviso,
    };
  }

  private async _emitirNfseServicoUnico(opts: {
    login: string;
    valor: number;
    servico: string;
    descricao: string;
    password: string;
    ambiente: string;
    aliquota: string;
    currentRpsNumber: number;
    nextNfseNumber: number;
    targetSeries: string;
  }): Promise<{ ok: boolean; error?: any; nfse?: any }> {
    const {
      login,
      valor,
      servico,
      descricao,
      password,
      ambiente,
      aliquota,
      currentRpsNumber,
      nextNfseNumber,
      targetSeries,
    } = opts;

    const ClientRepository = MkauthSource.getRepository(ClientesEntities);
    const ClientData = await ClientRepository.findOne({ where: { login } });
    if (!ClientData) {
      return { ok: false, error: `Cliente ${login} não encontrado` };
    }

    const ibgeId = await codigoIbgeDaCidade(ClientData?.cidade);

    const email =
      ClientData?.email && ClientData.email.trim() !== ""
        ? ClientData.email.trim()
        : "sememail@wiptelecom.com.br";

    // Prestador real nos dois ambientes (API nacional).
    const { cnpj: cnpjPrestador, inscricao: inscricaoPrestador } =
      this.prestadorEmissao();

    const aliquotaFmt = Number(aliquota || 0).toFixed(4);
    const serieToUse = ambiente === "homologacao" ? "wip99" : targetSeries;
    const emailToUse =
      ambiente === "homologacao" ? "suporte_wiptelecom@outlook.com" : email;
    const optanteSimples = "1";

    const dps = this.nacionalXml.createDpsXml({
      ambiente,
      serie: serieToUse,
      numero: currentRpsNumber,
      codigoMunicipio: codigoMunicipioEmissor(ambiente),
      prestador: {
        cnpj: cnpjPrestador || "",
        inscricaoMunicipal: inscricaoPrestador || "",
        optanteSimples,
      },
      tomador: {
        cpfCnpj: ClientData.cpf_cnpj || "",
        nome: this.removerAcentos(ClientData.nome || ""),
        logradouro: this.removerAcentos(ClientData.endereco || ""),
        numero: ClientData.numero || "",
        complemento: this.removerAcentos(ClientData.complemento || ""),
        bairro: this.removerAcentos(ClientData.bairro || ""),
        codigoMunicipio: ibgeId,
        cep: ClientData.cep?.replace(/[^0-9]/g, "") || "",
        telefone: ClientData.celular?.replace(/[^0-9]/g, "") || "",
        email: emailToUse,
      },
      servico: {
        itemListaServico: servico,
        discriminacao: this.removerAcentos(descricao || "Servicos Adicionais"),
      },
      valores: {
        valorServicos: Number(valor),
        aliquota: aliquotaFmt,
        issRetido: 2,
      },
    });

    let envio: Awaited<ReturnType<NFSEController["enviarDpsNacional"]>>;
    try {
      envio = await this.enviarDpsNacional([dps], password, ambiente);
    } catch (err: any) {
      console.error(
        "[NFSE-Servicos] SOAP fault para",
        login,
        ":",
        err?.message || err,
      );
      return { ok: false, error: err?.message || String(err) };
    }

    const resultado = envio.porDps.get(dps.id);
    const temSucesso = resultado?.nota;

    if (!temSucesso) {
      const erro = resultado?.erros.length
        ? resumoMensagens(resultado.erros)
        : envio.responseXml.slice(0, 2000);
      console.error("[NFSE-Servicos] Falha para", login, "— erro:", erro);
      return { ok: false, error: erro };
    }

    const NsfeData = AppDataSource.getRepository(NFSE);
    const novoRegistro = NsfeData.create({
      login,
      numeroRps: currentRpsNumber,
      serieRps: serieToUse,
      tipoRps: 1,
      dataEmissao: new Date(),
      competencia: new Date(),
      valorServico: Number(valor),
      aliquota: Number(aliquota) || 0,
      issRetido: 2,
      responsavelRetencao: 1,
      itemListaServico: servico,
      discriminacao: descricao || "Servicos Adicionais",
      codigoMunicipio: 0,
      exigibilidadeIss: 1,
      cnpjPrestador: cnpjPrestador || "",
      inscricaoMunicipalPrestador: inscricaoPrestador || "",
      cpfTomador: ClientData.cpf_cnpj.replace(/[^0-9]/g, "") || "",
      razaoSocialTomador: ClientData.nome || "",
      enderecoTomador: ClientData.endereco || "",
      numeroEndereco: ClientData.numero || "",
      complemento: ClientData.complemento || undefined,
      bairro: ClientData.bairro || "",
      uf: "SP",
      cep: ClientData.cep.replace(/[^0-9]/g, "") || "",
      telefoneTomador: ClientData.celular.replace(/[^0-9]/g, "") || undefined,
      emailTomador: email,
      optanteSimplesNacional: 1,
      incentivoFiscal: 2,
      ambiente,
      status: "Ativa",
      numeroNfe: Number(temSucesso.numero) || nextNfseNumber,
      modelo: "sefin",
      chaveNfse: temSucesso.chave || null,
      idDps: dps.id,
    });
    await NsfeData.save(novoRegistro);
    return {
      ok: true,
      nfse: { numero: temSucesso.numero, chave: temSucesso.chave },
    };
  }

  public EmitirNfseServicos = async (req: Request, res: Response) => {
    try {
      const {
        logins,
        password,
        ambiente = "homologacao",
        aliquota,
        servico,
        nfeNumber,
        ultimoRps,
      } = req.body as {
        logins?: string[];
        password?: string;
        ambiente?: string;
        aliquota?: string;
        servico?: string;
        nfeNumber?: string | number;
        ultimoRps?: string | number;
      };

      if (!Array.isArray(logins) || logins.length === 0) {
        res.status(400).json({ error: "Selecione ao menos um cliente." });
        return;
      }
      if (!password) {
        res.status(400).json({ error: "Informe a senha do certificado." });
        return;
      }

      // A NFSE exige o RPS: o usuário informa o último usado e as notas saem a
      // partir do seguinte, uma a uma.
      const primeiroRps = proximoNumeroRps(ultimoRps);
      if (primeiroRps === null) {
        res
          .status(400)
          .json({ error: "Informe o último número de RPS usado." });
        return;
      }

      this.PASSWORD = password;
      this.configureProvider(ambiente);

      const NsfeData = AppDataSource.getRepository(NFSE);
      const lastProd = await NsfeData.findOne({
        where: { serieRps: Not("wip99") },
        order: { id: "DESC" },
      });
      const targetSeries = lastProd?.serieRps || "1";

      // O número de cada NFS-e vem da resposta da API nacional; este é só o
      // provisório, caso a resposta não traga o número.
      let nextNfseNumber = Number(nfeNumber) > 0 ? Number(nfeNumber) + 1 : 0;
      let currentRpsNumber = primeiroRps;

      const results: any[] = [];
      for (const login of logins) {
        const rows = (await MkauthSource.query(
          `SELECT ${sqlTagServico("nome")} AS nome, valor FROM sis_sercontratos
           WHERE UPPER(TRIM(login)) = UPPER(TRIM(?))
             AND ${sqlTagServico("nome")} IN ('STREAMER', 'CAMERA')`,
          [login],
        )) as { nome: string; valor: any }[];

        if (!rows.length) {
          results.push({ login, ok: false, error: "Sem serviços adicionais." });
          continue;
        }

        const qtdStreamer = rows.filter((r) => r.nome === "STREAMER").length;
        const qtdCamera = rows.filter((r) => r.nome === "CAMERA").length;
        const valorStreamer = rows
          .filter((r) => r.nome === "STREAMER")
          .reduce((s, r) => s + Number(r.valor || 0), 0);
        const valorCamera = rows
          .filter((r) => r.nome === "CAMERA")
          .reduce((s, r) => s + Number(r.valor || 0), 0);
        const valorTotal = valorStreamer + valorCamera;

        // Câmeras: o nome do serviço traz os canais gravando na nuvem e a cota
        // de armazenamento compartilhada, lidos do banco das câmeras.
        const resumoCamera =
          qtdCamera > 0 ? await buscarResumoCameraDeUmLogin(login) : null;

        const partes: string[] = [];
        if (qtdStreamer > 0)
          partes.push(
            `${nomeStreaming(valorStreamer / qtdStreamer)} (${qtdStreamer}x): R$ ${formatBRL(valorStreamer)}`,
          );
        if (qtdCamera > 0)
          partes.push(
            `${nomeServicoCamera(resumoCamera, valorCamera)}: R$ ${formatBRL(valorCamera)}`,
          );
        const descricao = `Servicos adicionais - ${partes.join(" / ")} - Total: R$ ${formatBRL(valorTotal)}`;

        const r = await this._emitirNfseServicoUnico({
          login,
          valor: valorTotal,
          servico: servico || "Servicos Adicionais",
          descricao,
          password,
          ambiente,
          aliquota: aliquota || "",
          currentRpsNumber,
          nextNfseNumber,
          targetSeries,
        });
        results.push({
          login,
          ok: r.ok,
          error: r.error,
          numeroRps: currentRpsNumber,
          numeroNfe: Number(r.nfse?.numero) || nextNfseNumber,
          valor: valorTotal,
        });

        if (r.ok) {
          currentRpsNumber += 1;
          nextNfseNumber += 1;
        }
      }

      const okCount = results.filter((r) => r.ok).length;
      res.json({
        message: `${okCount}/${results.length} NFSE(s) emitida(s).`,
        results,
      });
    } catch (error: any) {
      console.error("Erro EmitirNfseServicos:", error?.message);
      res.status(500).json({ error: "Erro interno", detalhes: error?.message });
    }
  };
}

export default new NFSEController();
