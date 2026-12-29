import { Response } from "express";
import { EntityManager } from "typeorm";
import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import { juntarTecnicos, outrosTecnicos } from "./chamadoTecnicos";
import { agoraMk } from "./mkauthTitulos";

/**
 * Avisos para o app dos técnicos (Notificacao_app), sem Firebase: cada celular
 * mantém uma conexão aberta (Server-Sent Events) e recebe os avisos por ela.
 *
 * Todo aviso é gravado antes de ser enviado. O celular guarda o id do último
 * que mostrou e manda ao reconectar, então o que saiu enquanto ele estava sem
 * internet chega depois, sem repetir.
 *
 * O chamado que sai do técnico, é concluído ou fechado some do app: a lista (`avisosDoLogin`) só traz os
 * abertos que ainda estão com ele, e a linha `: mudou` no canal faz o app buscá-la de novo.
 *
 * As conexões ficam na memória: vale para um processo só (como o pm2 roda hoje).
 */

const BATIDA_MS = 25_000;
const LOTE = 50;
/** O aviso de teste some sozinho do app depois deste tempo. */
const TESTE_S = 30;
/** De quanto em quanto tempo o MK-Auth é conferido. */
const VIGIA_MS = 10_000;
/** Mesmo corte da fila: chamado mais antigo que ficou aberto é sobra. */
const FILA_DESDE = "2026-01-01";

interface Conexao {
  loginId: number;
  sessaoId: number;
  res: Response;
  /** id do último aviso mandado nesta conexão. */
  ultimo: number;
  enviando: boolean;
  /** Chegou aviso novo durante um envio: passa de novo. */
  denovo: boolean;
}

/** Aviso como o app recebe. */
export interface AvisoDoApp {
  id: number;
  chamado: string | null;
  titulo: string;
  texto: string;
  criado_em: string;
  /** Só no aviso de teste: segundos que faltam para ele sumir. */
  restam: number | null;
}

const COLUNAS_AVISO = `a.id, a.chamado, a.titulo, a.texto, DATE_FORMAT(a.criado_em, '%Y-%m-%d %H:%i') AS criado_em,
  IF(a.chamado IS NULL, ${TESTE_S} - TIMESTAMPDIFF(SECOND, a.criado_em, ?), NULL) AS restam`;
/** Deixa de fora o teste vencido. O `?` é a hora atual, como em COLUNAS_AVISO. */
const NAO_VENCEU = `(a.chamado IS NOT NULL OR a.criado_em > ? - INTERVAL ${TESTE_S} SECOND)`;
/** O chamado pode ir e voltar para o mesmo técnico: vale só o aviso mais novo dele. */
const MAIS_NOVO = `NOT EXISTS (SELECT 1 FROM notificacao_app_avisos n
                     WHERE n.login_id = a.login_id AND n.chamado = a.chamado AND n.id > a.id)`;

const PRIORIDADE: Record<string, string> = {
  critica: "Crítica",
  alta: "Alta",
  normal: "Normal",
  baixa: "Baixa",
};

/** Em notificacao_app_chamados, chamado sem técnico é uma linha com 0. */
const comSemTecnico = (tecnicos: number[]) => (tecnicos.length ? tecnicos : [0]);

class NotificacaoAppService {
  private conexoes = new Set<Conexao>();
  private relogio: NodeJS.Timeout | null = null;
  private vigia: NodeJS.Timeout | null = null;
  private vigiando = false;
  private vigiaFalhou = false;
  /** Chamados em aberto na última passada da vigia: id -> número. */
  private abertos: Map<number, string> | null = null;
  /** Conferências de técnico, uma depois da outra. */
  private emOrdem: Promise<void> = Promise.resolve();

  /** Abre o canal de um celular e já manda os avisos que ele perdeu. */
  public conectar(loginId: number, sessaoId: number, depois: number, res: Response) {
    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Sem isto o nginx segura os avisos no buffer.
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();
    res.write(": conectado\n\n");

    const c: Conexao = { loginId, sessaoId, res, ultimo: depois, enviando: false, denovo: false };
    this.conexoes.add(c);
    res.on("error", () => this.conexoes.delete(c));
    res.on("close", () => {
      this.conexoes.delete(c);
      this.marcarVisto(sessaoId);
    });
    this.marcarVisto(sessaoId);
    this.ligarRelogio();
    void this.enviarPendentes(c);
  }

  /** Sessões com o app conectado agora. */
  public sessoesConectadas(): Set<number> {
    return new Set([...this.conexoes].map((c) => c.sessaoId));
  }

  /** Derruba as conexões de um login (senha trocada, desativado, excluído...). */
  public desconectar(loginId: number, sessaoId?: number) {
    for (const c of [...this.conexoes]) {
      if (c.loginId === loginId && (sessaoId === undefined || c.sessaoId === sessaoId)) c.res.end();
    }
  }

  /** Grava um aviso para um login e manda na hora aos aparelhos conectados. */
  public async avisar(loginId: number, titulo: string, texto: string, chamado: string | null) {
    await this.gravar(AppDataSource, loginId, titulo, texto, chamado);
    await this.empurrar(loginId);
  }

  /** Os 50 avisos mais novos do login, sem os de chamado concluído, fechado ou que não está mais com ele. */
  public async avisosDoLogin(loginId: number): Promise<AvisoDoApp[]> {
    const agora = agoraMk();
    const avisos: AvisoDoApp[] = await AppDataSource.query(
      // Busca mais do que mostra, porque os que saíram do técnico são descartados.
      `SELECT ${COLUNAS_AVISO} FROM notificacao_app_avisos a
        WHERE a.login_id = ? AND ${NAO_VENCEU} AND ${MAIS_NOVO} ORDER BY a.id DESC LIMIT 200`,
      [agora, loginId, agora],
    );
    return (await this.aindaDoLogin(loginId, avisos)).slice(0, 50);
  }

  /**
   * Avisa os aparelhos do login que a lista de chamados mudou. É uma linha de
   * comentário do SSE: a versão antiga do app ignora.
   */
  public mudou(loginId: number) {
    for (const c of this.conexoes) if (c.loginId === loginId) c.res.write(": mudou\n\n");
  }

  /** O chamado foi concluído (ou desfeito): quem tem aviso dele confere a lista. Nunca lança. */
  public async chamadosMudaram(numeros: string[]) {
    try {
      const logins: { id: number }[] = await AppDataSource.query(
        `SELECT DISTINCT login_id AS id FROM notificacao_app_avisos WHERE chamado IN (?)`,
        [numeros],
      );
      for (const l of logins) this.mudou(l.id);
    } catch (error) {
      console.error("[NotificacaoApp] Falha ao avisar que o chamado mudou:", error);
    }
  }

  /** Tira os avisos de chamado concluído, fechado ou em que nenhum dos técnicos atuais é do login. */
  private async aindaDoLogin(loginId: number, avisos: AvisoDoApp[]): Promise<AvisoDoApp[]> {
    const numeros = [...new Set(avisos.filter((a) => a.chamado).map((a) => String(a.chamado)))];
    if (!numeros.length) return avisos;
    const [chamados, tecnicos] = await Promise.all([
      MkauthSource.query(
        `SELECT id, chamado, COALESCE(tecnico, 0) AS tecnico FROM sis_suporte
          WHERE status = 'aberto' AND chamado IN (?)`,
        [numeros],
      ),
      AppDataSource.query(`SELECT tecnico_id FROM notificacao_app_tecnicos WHERE login_id = ?`, [loginId]),
    ]);
    const meus = new Set(tecnicos.map((t: any) => Number(t.tecnico_id)));
    const outros = await outrosTecnicos(chamados.map((c: any) => Number(c.id)));
    const doLogin = chamados.filter((c: any) =>
      juntarTecnicos(c.tecnico, outros.get(Number(c.id))).some((t) => meus.has(t)),
    );
    const marcas = doLogin.length
      ? await AppDataSource.query(`SELECT chamado_id FROM chamados_concluidos WHERE chamado_id IN (?)`, [
          doLogin.map((c: any) => c.id),
        ])
      : [];
    const concluidos = new Set(marcas.map((x: any) => Number(x.chamado_id)));
    const comigo = new Set(
      doLogin.filter((c: any) => !concluidos.has(Number(c.id))).map((c: any) => String(c.chamado)),
    );
    return avisos.filter((a) => !a.chamado || comigo.has(String(a.chamado)));
  }

  /**
   * Confere os técnicos atuais do chamado (o do MK-Auth e os outros marcados na
   * fila) e, se mudaram desde a última vez, avisa os logins ativos atrelados a
   * cada técnico que entrou e tira o chamado do app de quem o perdeu. Nunca lança: o aviso não
   * pode derrubar a alteração do chamado.
   *
   * Um chamado por vez, porque a fila do painel e a vigia do MK-Auth podem
   * achar a mesma troca juntas: só a primeira avisa.
   */
  public avisarTecnicoDoChamado(chamadoId: number): Promise<void> {
    this.emOrdem = this.emOrdem
      .then(() => this.conferirTecnico(chamadoId))
      .catch((error) => console.error("[NotificacaoApp] Falha ao avisar o técnico:", error));
    return this.emOrdem;
  }

  /** Liga a vigia que acha o técnico trocado direto no MK-Auth. */
  public start() {
    if (this.vigia) return;
    this.vigia = setInterval(() => void this.vigiarMkauth(), VIGIA_MS);
  }

  /**
   * Compara os técnicos dos chamados em aberto com os últimos conhecidos de
   * cada um. Os conhecidos ficam no banco, então a troca feita com o backend
   * parado também é avisada quando ele volta. O que foi fechado, excluído ou
   * reaberto desde a última passada faz o app conferir a lista (ao religar o
   * backend não precisa: todo app confere quando reconecta).
   */
  public async vigiarMkauth() {
    if (this.vigiando || !MkauthSource.isInitialized || !AppDataSource.isInitialized) return;
    this.vigiando = true;
    try {
      const atuais: { id: number; chamado: string; tecnico: number }[] = await MkauthSource.query(
        `SELECT id, chamado, COALESCE(tecnico, 0) AS tecnico FROM sis_suporte
          WHERE status = 'aberto' AND abertura >= '${FILA_DESDE}' ORDER BY id`,
      );
      const abertos = new Map(atuais.map((c) => [Number(c.id), String(c.chamado)]));
      const antes = this.abertos ?? abertos;
      const mudaram = [
        ...[...antes].filter(([id]) => !abertos.has(id)),
        ...[...abertos].filter(([id]) => !antes.has(id)),
      ].map(([, chamado]) => chamado);
      if (mudaram.length) await this.chamadosMudaram(mudaram);
      this.abertos = abertos;

      const linhas: { chamado_id: number; tecnico_id: number }[] = await AppDataSource.query(
        `SELECT chamado_id, tecnico_id FROM notificacao_app_chamados`,
      );
      const conhecidos = new Map<number, Set<number>>();
      for (const l of linhas) {
        const id = Number(l.chamado_id);
        conhecidos.set(id, (conhecidos.get(id) ?? new Set()).add(Number(l.tecnico_id)));
      }

      // Primeira vez: só anota como está, senão avisaria todos os chamados antigos.
      if (!conhecidos.has(0)) {
        await AppDataSource.query(
          `INSERT IGNORE INTO notificacao_app_chamados (chamado_id, tecnico_id) VALUES ?`,
          [[[0, 0], ...atuais.map((c) => [c.id, c.tecnico])]],
        );
        this.vigiaFalhou = false;
        return;
      }
      const outros = await outrosTecnicos();
      for (const c of atuais) {
        const id = Number(c.id);
        const antes = conhecidos.get(id);
        const agora = comSemTecnico(juntarTecnicos(c.tecnico, outros.get(id)));
        if (antes?.size !== agora.length || agora.some((t) => !antes.has(t))) {
          await this.avisarTecnicoDoChamado(id);
        }
      }
      this.vigiaFalhou = false;
    } catch (error) {
      // MK-Auth fora do ar: um registro por queda, não um a cada passada.
      if (!this.vigiaFalhou) console.error("[NotificacaoApp] Falha ao vigiar o MK-Auth:", error);
      this.vigiaFalhou = true;
    } finally {
      this.vigiando = false;
    }
  }

  private async conferirTecnico(chamadoId: number) {
    const [c] = await MkauthSource.query(
      `SELECT chamado, assunto, nome, login, prioridade, COALESCE(tecnico, 0) AS tecnico,
              DATE_FORMAT(visita, '%d/%m/%Y %H:%i') AS visita
         FROM sis_suporte WHERE id = ? AND status = 'aberto' LIMIT 1`,
      [chamadoId],
    );
    if (!c) return;
    const atuais = comSemTecnico(
      juntarTecnicos(c.tecnico, (await outrosTecnicos([chamadoId])).get(chamadoId)),
    );
    const prioridade = String(c.prioridade || "normal");
    const texto = [
      `Cliente: ${c.nome || c.login || "sem nome"}${c.nome && c.login ? ` (${c.login})` : ""}`,
      `Prioridade: ${PRIORIDADE[prioridade.toLowerCase()] ?? prioridade}`,
      `Visita: ${c.visita || "sem data"}`,
      `Chamado nº ${c.chamado}`,
    ].join("\n");

    // Técnicos conhecidos e avisos juntos: se um falhar, a próxima passada tenta de novo.
    const resultado = await AppDataSource.transaction(async (m) => {
      const linhas: { tecnico_id: number }[] = await m.query(
        `SELECT tecnico_id FROM notificacao_app_chamados WHERE chamado_id = ? FOR UPDATE`,
        [chamadoId],
      );
      const antes = linhas.map((l) => Number(l.tecnico_id));
      const entraram = atuais.filter((t) => !antes.includes(t));
      const sairam = antes.filter((t) => !atuais.includes(t));
      if (!entraram.length && !sairam.length) return null;
      if (sairam.length) {
        await m.query(`DELETE FROM notificacao_app_chamados WHERE chamado_id = ? AND tecnico_id IN (?)`, [
          chamadoId,
          sairam,
        ]);
      }
      if (entraram.length) {
        await m.query(`INSERT INTO notificacao_app_chamados (chamado_id, tecnico_id) VALUES ?`, [
          entraram.map((t) => [chamadoId, t]),
        ]);
      }
      // Quem já tinha aviso deste chamado: pode ter acabado de perder ele.
      const tinham: { id: number }[] = await m.query(
        `SELECT DISTINCT login_id AS id FROM notificacao_app_avisos WHERE chamado = ?`,
        [String(c.chamado)],
      );
      const novos = entraram.filter((t) => t > 0);
      if (!novos.length) return { tinham, avisados: [] };
      // DISTINCT: um login com dois dos técnicos recebe um aviso só.
      const avisados: { id: number }[] = await m.query(
        `SELECT DISTINCT l.id FROM notificacao_app_logins l
           JOIN notificacao_app_tecnicos t ON t.login_id = l.id
          WHERE t.tecnico_id IN (?) AND l.ativo = 1`,
        [novos],
      );
      for (const l of avisados) {
        await this.gravar(m, l.id, `Novo chamado: ${c.assunto || "sem assunto"}`, texto, String(c.chamado));
      }
      return { tinham, avisados };
    });
    if (!resultado) return;
    for (const l of resultado.tinham) this.mudou(l.id);
    for (const l of resultado.avisados) await this.empurrar(l.id);
  }

  private async gravar(
    banco: Pick<EntityManager, "query">,
    loginId: number,
    titulo: string,
    texto: string,
    chamado: string | null,
  ) {
    await banco.query(
      `INSERT INTO notificacao_app_avisos (login_id, chamado, titulo, texto, criado_em)
       VALUES (?, ?, ?, ?, ?)`,
      [loginId, chamado, titulo.slice(0, 300), texto, agoraMk()],
    );
  }

  /** Manda os avisos pendentes aos aparelhos conectados do login. */
  private async empurrar(loginId: number) {
    await Promise.all(
      [...this.conexoes].filter((c) => c.loginId === loginId).map((c) => this.enviarPendentes(c)),
    );
  }

  private async enviarPendentes(c: Conexao) {
    if (c.enviando) {
      c.denovo = true;
      return;
    }
    c.enviando = true;
    try {
      let cheio: boolean;
      do {
        c.denovo = false;
        const agora = agoraMk();
        const avisos: AvisoDoApp[] = await AppDataSource.query(
          `SELECT ${COLUNAS_AVISO} FROM notificacao_app_avisos a
            WHERE a.login_id = ? AND a.id > ? AND ${NAO_VENCEU} AND ${MAIS_NOVO} ORDER BY a.id LIMIT ${LOTE}`,
          [agora, c.loginId, c.ultimo, agora],
        );
        // Celular que estava sem internet não toca por chamado que já foi para
        // outro. Com o MK-Auth fora do ar, manda todos: melhor sobrar que faltar.
        const vale = await this.aindaDoLogin(c.loginId, avisos).catch(() => avisos);
        for (const a of vale) {
          if (!this.conexoes.has(c)) return;
          c.res.write(`id: ${a.id}\nevent: aviso\ndata: ${JSON.stringify(a)}\n\n`);
        }
        if (avisos.length) c.ultimo = Number(avisos[avisos.length - 1].id);
        cheio = avisos.length === LOTE;
      } while (cheio || c.denovo);
    } catch (error) {
      console.error("[NotificacaoApp] Falha ao enviar avisos:", error);
    } finally {
      c.enviando = false;
    }
  }

  private marcarVisto(sessaoId: number) {
    AppDataSource.query(`UPDATE notificacao_app_sessoes SET visto_em = ? WHERE id = ?`, [
      agoraMk(),
      sessaoId,
    ]).catch((error) => console.error("[NotificacaoApp] Falha ao marcar a sessão:", error));
  }

  /**
   * Batida periódica: segura a conexão aberta no nginx (que corta após 60 s
   * parada), deixa o celular perceber que caiu e reenvia o que tenha falhado.
   */
  private ligarRelogio() {
    if (this.relogio) return;
    this.relogio = setInterval(() => {
      if (!this.conexoes.size) {
        clearInterval(this.relogio!);
        this.relogio = null;
        return;
      }
      for (const c of this.conexoes) {
        c.res.write(": batida\n\n");
        void this.enviarPendentes(c);
      }
    }, BATIDA_MS);
    this.relogio.unref();
  }
}

export default new NotificacaoAppService();
