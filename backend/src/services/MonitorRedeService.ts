import { LessThan, MoreThanOrEqual, In } from "typeorm";
import AppDataSource from "../database/DataSource";
import { MonitorRedeHost, SituacaoHost } from "../entities/MonitorRedeHost";
import { MonitorRedeEvento } from "../entities/MonitorRedeEvento";
import { MonitorRedeConfig } from "../entities/MonitorRedeConfig";
import { ResultadoSonda, testar } from "./monitorRedeSondas";
import {
  dataHora,
  enviarParaTodos,
  escolherQuedas,
  escolherVoltas,
  montarVariaveis,
  normalizarNumeros,
} from "./monitorRedeAvisos";

/** Resolução do agendador: a cada segundo vê quem já passou do intervalo. */
const TICK_MS = 1000;
/** Testes rodando ao mesmo tempo, no máximo. */
const PARALELO = 25;
/** Pontos de latência guardados em memória por equipamento (gráfico da tela). */
const PONTOS_HISTORICO = 60;
/** Histórico de quedas mantido no banco. */
const DIAS_EVENTOS = 90;
/** Relê o cadastro do banco de tempos em tempos (outra instância, edição manual). */
const RECARREGAR_MS = 60_000;
/** De quanto em quanto tempo confere se há aviso de WhatsApp a mandar. */
const AVISOS_MS = 5000;
/** Se nenhum número recebeu (template não aprovado, token vencido), espera antes de tentar de novo. */
const PAUSA_FALHA_ENVIO_MS = 5 * 60_000;

/** Configuração quando a linha ainda não existe no banco. */
const CONFIG_PADRAO = {
  id: 1,
  whatsapp_ativo: false,
  numeros: "",
  espera_minutos: 3,
  repetir_minutos: 30,
  avisar_volta: true,
};

export type PontoHistorico = { t: number; ms: number | null };

const FORA_DO_AR: SituacaoHost[] = ["caido", "inalcancavel"];

/**
 * Próxima situação de um equipamento depois de um teste.
 * Falhou menos vezes que o limite → "alerta"; chegou ao limite → "caido", ou
 * "inalcancavel" se o equipamento pai (por onde ele é alcançado) está fora.
 */
export function proximaSituacao(
  atual: { situacao: SituacaoHost; falhas_seguidas: number; falhas_para_cair: number },
  resultado: { ok: boolean },
  paiForaDoAr: boolean,
): { situacao: SituacaoHost; falhas_seguidas: number } {
  if (resultado.ok) return { situacao: "ok", falhas_seguidas: 0 };

  const falhas = atual.falhas_seguidas + 1;
  const limite = Math.max(1, atual.falhas_para_cair || 1);
  if (falhas >= limite) {
    return { situacao: paiForaDoAr ? "inalcancavel" : "caido", falhas_seguidas: falhas };
  }
  // Já estava fora do ar: uma falha a mais não o rebaixa para "alerta".
  if (FORA_DO_AR.includes(atual.situacao)) {
    return { situacao: atual.situacao, falhas_seguidas: falhas };
  }
  return { situacao: "alerta", falhas_seguidas: falhas };
}

/**
 * Porcentagem do tempo em que o equipamento esteve no ar na janela, a partir
 * das mudanças de situação. "Caído" conta como fora; "falhando" (ainda não
 * confirmado), "inalcançável", pausado e desconhecido ficam fora da conta.
 */
export function calcularDisponibilidade(
  eventos: { de: string; para: string; created_at: Date }[],
  situacaoAtual: string,
  inicioJanela: number,
  agora: number,
  criadoEm: number,
): number | null {
  const comeco = Math.max(inicioJanela, criadoEm);
  if (agora <= comeco) return null;

  let situacao = eventos.length ? eventos[0].de : situacaoAtual;
  let marco = comeco;
  let noAr = 0;
  let fora = 0;

  const somar = (ate: number) => {
    const trecho = Math.max(0, ate - marco);
    if (situacao === "ok") noAr += trecho;
    else if (situacao === "caido") fora += trecho;
    marco = Math.max(marco, ate);
  };

  for (const e of eventos) {
    const t = new Date(e.created_at).getTime();
    if (t < comeco) {
      situacao = e.para;
      continue;
    }
    somar(t);
    situacao = e.para;
  }
  somar(agora);

  const total = noAr + fora;
  if (total <= 0) return null;
  return Math.round((noAr / total) * 10000) / 100;
}

class MonitorRedeService {
  private hosts = new Map<number, MonitorRedeHost>();
  private emTeste = new Set<number>();
  private historico = new Map<number, PontoHistorico[]>();
  private timer: NodeJS.Timeout | null = null;
  private carregado = false;
  private ultimaCarga = 0;
  private ultimaLimpeza = 0;
  private ultimoAviso = 0;
  private avisando = false;
  private envioPausadoAte = 0;
  private config: MonitorRedeConfig | null = null;

  private get hostRepo() {
    return AppDataSource.getRepository(MonitorRedeHost);
  }

  private get eventoRepo() {
    return AppDataSource.getRepository(MonitorRedeEvento);
  }

  private get configRepo() {
    return AppDataSource.getRepository(MonitorRedeConfig);
  }

  /** Configuração dos avisos (lida do banco e guardada até alguém salvar). */
  lerConfig = async (): Promise<MonitorRedeConfig> => {
    if (this.config) return this.config;
    const salva = await this.configRepo.findOne({ where: { id: 1 } });
    this.config = salva ?? this.configRepo.create(CONFIG_PADRAO);
    return this.config;
  };

  salvarConfig = async (dados: Omit<typeof CONFIG_PADRAO, "id">): Promise<MonitorRedeConfig> => {
    await this.configRepo.save({ ...dados, id: 1 });
    this.config = null;
    this.envioPausadoAte = 0;
    return this.lerConfig();
  };

  /** Mensagem de exemplo para os números (botão "Enviar teste" da engrenagem). */
  enviarTeste = async (numerosTexto?: string) => {
    const cfg = await this.lerConfig();
    const numeros = normalizarNumeros(numerosTexto ?? cfg.numeros);
    if (!numeros.length) return { enviados: 0, erros: [{ numero: "-", erro: "Nenhum número válido" }] };
    return enviarParaTodos(numeros, [
      "Teste do monitor de rede",
      "TESTE",
      dataHora(Date.now()),
      "Se esta mensagem chegou, os avisos de queda vão chegar neste número",
    ]);
  };

  start = () => {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((e) => console.error("[MonitorRede] Erro no tick:", e));
    }, TICK_MS);
    this.timer.unref?.();
  };

  stop = () => {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  };

  /** Relê o cadastro do banco (depois de criar, editar ou remover). */
  recarregar = async () => {
    if (!AppDataSource.isInitialized) return;
    const lista = await this.hostRepo.find();
    const novos = new Map(lista.map((h) => [h.id, h]));
    for (const id of this.historico.keys()) {
      if (!novos.has(id)) this.historico.delete(id);
    }
    this.hosts = novos;
    this.carregado = true;
    this.ultimaCarga = Date.now();
  };

  pontos = (id: number): PontoHistorico[] => this.historico.get(id) ?? [];

  /** Disponibilidade das últimas `horas` de cada equipamento. */
  disponibilidade = async (
    hosts: MonitorRedeHost[],
    horas = 24,
  ): Promise<Record<number, number | null>> => {
    const agora = Date.now();
    const inicio = agora - horas * 3600_000;
    const ids = hosts.map((h) => h.id);
    if (!ids.length) return {};

    const eventos = await this.eventoRepo.find({
      where: { host_id: In(ids), created_at: MoreThanOrEqual(new Date(inicio)) },
      order: { id: "ASC" },
    });
    const porHost = new Map<number, MonitorRedeEvento[]>();
    for (const e of eventos) {
      const lista = porHost.get(e.host_id) ?? [];
      lista.push(e);
      porHost.set(e.host_id, lista);
    }

    const resultado: Record<number, number | null> = {};
    for (const h of hosts) {
      resultado[h.id] = calcularDisponibilidade(
        porHost.get(h.id) ?? [],
        h.situacao,
        inicio,
        agora,
        new Date(h.created_at).getTime(),
      );
    }
    return resultado;
  };

  /** Testa agora, fora do intervalo (botão "Testar" da tela). */
  testarAgora = async (id: number): Promise<MonitorRedeHost | null> => {
    if (!this.carregado) await this.recarregar();
    const host = this.hosts.get(id);
    if (!host) return null;
    if (!this.emTeste.has(id)) await this.verificar(host);
    return this.hosts.get(id) ?? null;
  };

  /**
   * Liga ou desliga o monitoramento. Pausar grava o evento; religar volta para
   * "desconhecido" até o próximo teste.
   */
  mudarAtivo = async (host: MonitorRedeHost, ativo: boolean) => {
    if (host.ativo === ativo) return;
    const de = host.situacao;
    const para: SituacaoHost = ativo ? "desconhecido" : "pausado";
    await this.hostRepo.update(host.id, {
      ativo,
      situacao: para,
      situacao_desde: new Date(),
      falhas_seguidas: 0,
      latencia_ms: null,
      // pausado não avisa a volta de uma queda antiga
      alerta_queda_em: null,
    });
    await this.eventoRepo.insert({
      host_id: host.id,
      de,
      para,
      latencia_ms: null,
      mensagem: ativo ? "Monitoramento religado" : "Monitoramento pausado",
    });
    this.historico.delete(host.id);
  };

  private tick = async () => {
    if (!AppDataSource.isInitialized) return;
    const agora = Date.now();

    if (!this.carregado || agora - this.ultimaCarga > RECARREGAR_MS) {
      await this.recarregar();
    }

    if (!this.avisando && agora - this.ultimoAviso >= AVISOS_MS) {
      this.ultimoAviso = agora;
      this.avisando = true;
      this.processarAvisos()
        .catch((e) => console.error("[MonitorRede] Erro nos avisos de WhatsApp:", e))
        .finally(() => (this.avisando = false));
    }

    if (agora - this.ultimaLimpeza > 3600_000) {
      this.ultimaLimpeza = agora;
      this.eventoRepo
        .delete({ created_at: LessThan(new Date(agora - DIAS_EVENTOS * 86400_000)) })
        .catch((e) => console.error("[MonitorRede] Erro ao limpar eventos antigos:", e));
    }

    for (const host of this.hosts.values()) {
      if (this.emTeste.size >= PARALELO) break;
      if (!host.ativo || this.emTeste.has(host.id)) continue;
      const ultima = host.ultima_verificacao ? new Date(host.ultima_verificacao).getTime() : 0;
      const intervalo = Math.max(host.intervalo || 30, 5) * 1000;
      if (agora - ultima < intervalo) continue;
      this.verificar(host).catch((e) =>
        console.error(`[MonitorRede] Erro ao testar ${host.nome}:`, e),
      );
    }
  };

  /** Grava no banco e na memória os campos de aviso de um equipamento. */
  private marcarAviso = async (
    ids: number[],
    campos: Pick<Partial<MonitorRedeHost>, "alerta_queda_em" | "ultimo_alerta_em">,
  ) => {
    if (!ids.length) return;
    await this.hostRepo.update({ id: In(ids) }, campos);
    for (const id of ids) {
      const h = this.hosts.get(id);
      if (h) Object.assign(h, campos);
    }
  };

  /**
   * Avisos por WhatsApp (template monitor_rede_alerta). Contra falso positivo:
   * só "caído" (já passou das falhas seguidas) há `espera_minutos`, testado de
   * novo na hora de mandar; "inalcançável" não avisa sozinho; o mesmo
   * equipamento não avisa de novo antes de `repetir_minutos`; a volta só é
   * avisada se a queda foi, depois de `espera_minutos` no ar. Quedas do mesmo
   * momento vão numa mensagem só.
   */
  private processarAvisos = async () => {
    const todos = [...this.hosts.values()];

    // Pausado ou com aviso desligado: esquece a queda avisada, sem mandar a volta.
    const esquecer = todos.filter((h) => h.alerta_queda_em && (!h.ativo || !h.avisar));
    await this.marcarAviso(esquecer.map((h) => h.id), { alerta_queda_em: null });

    const cfg = await this.lerConfig();
    const numeros = normalizarNumeros(cfg.numeros);
    if (!cfg.whatsapp_ativo || !numeros.length) return;
    const agora = Date.now();
    if (agora < this.envioPausadoAte) return;

    // ---- quedas ----
    const candidatos = escolherQuedas(todos, cfg, agora);
    if (candidatos.length) {
      // Confirmação: testa de novo agora; quem respondeu não gera aviso.
      const resultados = await Promise.all(
        candidatos.map(async (h) => ((await testar(h).catch(() => ({ ok: false }))).ok ? null : h)),
      );
      const confirmados = resultados.filter((h): h is MonitorRedeHost => !!h);
      if (confirmados.length) {
        const variaveis = montarVariaveis("queda", confirmados, todos, agora);
        const r = await enviarParaTodos(numeros, variaveis);
        this.registrarEnvio("queda", confirmados, r);
        if (r.enviados > 0) {
          const quando = new Date();
          await this.marcarAviso(
            confirmados.map((h) => h.id),
            { alerta_queda_em: quando, ultimo_alerta_em: quando },
          );
        } else {
          this.envioPausadoAte = Date.now() + PAUSA_FALHA_ENVIO_MS;
          return;
        }
      }
    }

    // ---- voltas ----
    const voltas = escolherVoltas(todos, cfg, agora);
    if (!voltas.length) return;
    if (!cfg.avisar_volta) {
      await this.marcarAviso(voltas.map((h) => h.id), { alerta_queda_em: null });
      return;
    }
    // Quando cada um caiu (último evento "→ caído"), para dizer quanto ficou fora.
    const caiuEm: Record<number, number> = {};
    for (const h of voltas) {
      const ev = await this.eventoRepo.findOne({
        where: { host_id: h.id, para: "caido" },
        order: { id: "DESC" },
      });
      if (ev) caiuEm[h.id] = new Date(ev.created_at).getTime();
    }
    const r = await enviarParaTodos(numeros, montarVariaveis("volta", voltas, todos, agora, caiuEm));
    this.registrarEnvio("volta", voltas, r);
    if (r.enviados > 0) {
      await this.marcarAviso(voltas.map((h) => h.id), { alerta_queda_em: null });
    } else {
      this.envioPausadoAte = Date.now() + PAUSA_FALHA_ENVIO_MS;
    }
  };

  private registrarEnvio = (
    tipo: "queda" | "volta",
    hosts: MonitorRedeHost[],
    r: { enviados: number; erros: { numero: string; erro: string }[] },
  ) => {
    const nomes = hosts.map((h) => h.nome).join(", ");
    console.log(`[MonitorRede] Aviso de ${tipo} (${nomes}): ${r.enviados} enviado(s)`);
    for (const e of r.erros) {
      // número sem os 4 últimos dígitos no log
      console.error(`[MonitorRede] Falha no WhatsApp para ${e.numero.slice(0, -4)}****: ${e.erro}`);
    }
  };

  private paiForaDoAr = (host: MonitorRedeHost): boolean => {
    if (!host.pai_id) return false;
    const pai = this.hosts.get(host.pai_id);
    return !!pai && pai.ativo && FORA_DO_AR.includes(pai.situacao);
  };

  private verificar = async (host: MonitorRedeHost) => {
    this.emTeste.add(host.id);
    try {
      let resultado: ResultadoSonda;
      try {
        resultado = await testar(host);
      } catch (e: any) {
        resultado = { ok: false, latencia_ms: null, mensagem: `Erro no teste: ${e?.message || e}` };
      }

      // O cadastro pode ter mudado (ou sido removido) enquanto testava.
      const atual = this.hosts.get(host.id);
      if (!atual || !atual.ativo) return;

      const anterior = atual.situacao;
      const proxima = proximaSituacao(atual, resultado, this.paiForaDoAr(atual));
      const mudou = proxima.situacao !== anterior;
      const agora = new Date();

      const pontos = this.historico.get(atual.id) ?? [];
      pontos.push({ t: agora.getTime(), ms: resultado.ok ? resultado.latencia_ms : null });
      if (pontos.length > PONTOS_HISTORICO) pontos.splice(0, pontos.length - PONTOS_HISTORICO);
      this.historico.set(atual.id, pontos);

      const alteracoes: Partial<MonitorRedeHost> = {
        situacao: proxima.situacao,
        falhas_seguidas: proxima.falhas_seguidas,
        latencia_ms: resultado.ok ? resultado.latencia_ms : null,
        ultima_mensagem: resultado.mensagem.slice(0, 255),
        ultima_verificacao: agora,
        ...(mudou || !atual.situacao_desde ? { situacao_desde: agora } : {}),
      };
      Object.assign(atual, alteracoes);
      await this.hostRepo.update(atual.id, alteracoes);

      if (mudou) {
        await this.eventoRepo.insert({
          host_id: atual.id,
          de: anterior,
          para: proxima.situacao,
          latencia_ms: alteracoes.latencia_ms ?? null,
          mensagem: resultado.mensagem.slice(0, 255),
        });
      }
    } finally {
      this.emTeste.delete(host.id);
    }
  };
}

export default new MonitorRedeService();
