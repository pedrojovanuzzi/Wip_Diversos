import bcrypt from "bcrypt";
import crypto from "crypto";
import { Request, Response } from "express";
import AppDataSource from "../database/DataSource";
import MkauthSource from "../database/MkauthSource";
import { hashDoToken } from "../middleware/SessaoNotificacaoApp";
import { juntarTecnicos, outrosTecnicos } from "../services/chamadoTecnicos";
import { marcarConcluido } from "../services/chamadoConcluido";
import { agoraMk, autorDe, ErroDeUso } from "../services/mkauthTitulos";
import { COLUNAS_DO_CLIENTE, secoesDoChamado } from "../services/notificacaoAppDetalhes";
import notificacaoApp from "../services/NotificacaoAppService";
import { descreverAcao } from "../utils/auditoria";

// Login inexistente também passa por um bcrypt.compare, para não responder
// mais rápido e denunciar quais logins existem.
const HASH_FALSO = bcrypt.hashSync("senha-que-nao-existe", 10);

const idDe = (req: Request) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw new ErroDeUso("Login inválido.");
  return id;
};

const normalizarLogin = (v: unknown) => String(v ?? "").trim().toLowerCase();

function validarLogin(v: unknown) {
  const login = normalizarLogin(v);
  if (!/^[a-z0-9._-]{3,50}$/.test(login)) {
    throw new ErroDeUso("O login precisa de 3 a 50 letras sem acento, números, ponto, traço ou _.");
  }
  return login;
}

function validarSenha(v: unknown) {
  const senha = typeof v === "string" ? v : "";
  // O bcrypt só lê os primeiros 72 bytes.
  if (senha.length < 6 || Buffer.byteLength(senha) > 72) {
    throw new ErroDeUso("A senha precisa ter de 6 a 72 caracteres.");
  }
  return senha;
}

/** Confere os técnicos no MK-Auth e devolve os ids sem repetição. */
async function validarTecnicos(v: unknown): Promise<number[]> {
  if (!Array.isArray(v)) throw new ErroDeUso("Lista de funcionários inválida.");
  const ids = [...new Set(v.map(Number))];
  if (ids.length > 100 || ids.some((i) => !Number.isInteger(i) || i <= 0)) {
    throw new ErroDeUso("Lista de funcionários inválida.");
  }
  if (!ids.length) throw new ErroDeUso("Atrele pelo menos um funcionário.");
  const achados = await MkauthSource.query(`SELECT id FROM sis_func WHERE id IN (?)`, [ids]);
  if (achados.length !== ids.length) throw new ErroDeUso("Funcionário não encontrado no MK-Auth.");
  return ids;
}

function responderErro(res: Response, error: any, mensagem: string) {
  if (error instanceof ErroDeUso) {
    res.status(400).json({ message: error.message });
    return;
  }
  if (error?.code === "ER_DUP_ENTRY") {
    res.status(400).json({ message: "Já existe um login com esse nome." });
    return;
  }
  console.error(`[NotificacaoApp] ${mensagem}`, error);
  res.status(500).json({ message: mensagem });
}

/**
 * Chamado do aviso `:id`. Lança se o aviso não é do login, se o chamado foi
 * concluído ou fechado ou se nenhum dos técnicos atuais dele está atrelado ao login.
 */
async function chamadoDoAviso(req: Request) {
  const { loginId } = req.sessaoApp!;
  const [aviso] = await AppDataSource.query(
    `SELECT chamado FROM notificacao_app_avisos WHERE id = ? AND login_id = ? LIMIT 1`,
    [Number(req.params.id) || 0, loginId],
  );
  if (!aviso?.chamado) throw new ErroDeUso("Chamado não encontrado.");
  const [c] = await MkauthSource.query(
    `SELECT id, chamado, assunto, status, prioridade, login, nome, COALESCE(tecnico, 0) AS tecnico,
            DATE_FORMAT(visita, '%d/%m/%Y %H:%i') AS visita,
            DATE_FORMAT(abertura, '%d/%m/%Y %H:%i') AS abertura
       FROM sis_suporte WHERE chamado = ? LIMIT 1`,
    [aviso.chamado],
  );
  if (!c) throw new ErroDeUso("Este chamado não existe mais no MK-Auth.");
  if (c.status !== "aberto") throw new ErroDeUso("Este chamado já foi fechado.");
  const id = Number(c.id);
  const tecnicos = juntarTecnicos(c.tecnico, (await outrosTecnicos([id])).get(id));
  const [meu] = await AppDataSource.query(
    `SELECT 1 FROM notificacao_app_tecnicos WHERE login_id = ? AND tecnico_id IN (?) LIMIT 1`,
    [loginId, tecnicos.length ? tecnicos : [0]],
  );
  if (!meu) throw new ErroDeUso("Este chamado não está mais com você.");
  const [marca] = await AppDataSource.query(`SELECT 1 FROM chamados_concluidos WHERE chamado_id = ?`, [c.id]);
  if (marca) throw new ErroDeUso("Este chamado já foi concluído.");
  return c;
}

class NotificacaoApp {
  // ---------- painel (nível 5) ----------

  /** Logins do app, com os funcionários e aparelhos de cada um, e os funcionários do MK-Auth. */
  public async listar(_req: Request, res: Response) {
    try {
      const [logins, vinculos, sessoes, tecnicos] = await Promise.all([
        AppDataSource.query(`SELECT id, login, ativo FROM notificacao_app_logins ORDER BY login`),
        AppDataSource.query(`SELECT login_id, tecnico_id FROM notificacao_app_tecnicos`),
        AppDataSource.query(
          `SELECT id, login_id, aparelho, DATE_FORMAT(visto_em, '%Y-%m-%d %H:%i') AS visto_em
             FROM notificacao_app_sessoes ORDER BY visto_em DESC`,
        ),
        MkauthSource.query(`SELECT id, nome FROM sis_func ORDER BY nome`),
      ]);
      const conectadas = notificacaoApp.sessoesConectadas();
      res.status(200).json({
        tecnicos: tecnicos.map((t: any) => ({ id: Number(t.id), nome: t.nome })),
        logins: logins.map((l: any) => ({
          id: l.id,
          login: l.login,
          ativo: !!l.ativo,
          tecnicos: vinculos
            .filter((v: any) => v.login_id === l.id)
            .map((v: any) => Number(v.tecnico_id)),
          aparelhos: sessoes
            .filter((s: any) => s.login_id === l.id)
            .map((s: any) => ({
              id: s.id,
              nome: s.aparelho,
              visto_em: s.visto_em,
              conectado: conectadas.has(s.id),
            })),
        })),
      });
    } catch (error) {
      responderErro(res, error, "Erro ao buscar os logins do app.");
    }
  }

  /** Cria um login. Corpo: `{ login, senha, tecnicos: number[] }`. */
  public async criar(req: Request, res: Response) {
    try {
      const login = validarLogin(req.body?.login);
      const senha = await bcrypt.hash(validarSenha(req.body?.senha), 10);
      const tecnicos = await validarTecnicos(req.body?.tecnicos);
      const id = await AppDataSource.transaction(async (m) => {
        const r = await m.query(
          `INSERT INTO notificacao_app_logins (login, senha, ativo, criado_em) VALUES (?, ?, 1, ?)`,
          [login, senha, agoraMk()],
        );
        await m.query(`INSERT INTO notificacao_app_tecnicos (login_id, tecnico_id) VALUES ?`, [
          tecnicos.map((t) => [r.insertId, t]),
        ]);
        return r.insertId;
      });
      descreverAcao(req, `Criou o login ${login} do app de notificação`);
      res.status(201).json({ id });
    } catch (error) {
      responderErro(res, error, "Erro ao criar o login.");
    }
  }

  /**
   * Muda login, senha, funcionários e/ou ativo. Trocar a senha ou desativar
   * tira o login de todos os aparelhos. Corpo: `{ login?, senha?, tecnicos?, ativo? }`.
   */
  public async alterar(req: Request, res: Response) {
    try {
      const id = idDe(req);
      const b = req.body || {};
      const login = b.login !== undefined ? validarLogin(b.login) : null;
      const senha = b.senha ? await bcrypt.hash(validarSenha(b.senha), 10) : null;
      const tecnicos = b.tecnicos !== undefined ? await validarTecnicos(b.tecnicos) : null;
      if (b.ativo !== undefined && typeof b.ativo !== "boolean") throw new ErroDeUso("Situação inválida.");
      const ativo: boolean | null = b.ativo ?? null;
      const derrubar = !!senha || ativo === false;

      const nome = await AppDataSource.transaction(async (m) => {
        const [l] = await m.query(
          `SELECT login FROM notificacao_app_logins WHERE id = ? FOR UPDATE`,
          [id],
        );
        if (!l) throw new ErroDeUso("Login não encontrado.");
        await m.query(
          `UPDATE notificacao_app_logins
              SET login = COALESCE(?, login), senha = COALESCE(?, senha), ativo = COALESCE(?, ativo)
            WHERE id = ?`,
          [login, senha, ativo === null ? null : Number(ativo), id],
        );
        if (tecnicos) {
          await m.query(`DELETE FROM notificacao_app_tecnicos WHERE login_id = ?`, [id]);
          await m.query(`INSERT INTO notificacao_app_tecnicos (login_id, tecnico_id) VALUES ?`, [
            tecnicos.map((t) => [id, t]),
          ]);
        }
        if (derrubar) await m.query(`DELETE FROM notificacao_app_sessoes WHERE login_id = ?`, [id]);
        return login ?? l.login;
      });
      if (derrubar) notificacaoApp.desconectar(id);
      // Funcionário tirado do login: os chamados dele somem do app.
      else if (tecnicos) notificacaoApp.mudou(id);
      descreverAcao(req, `Alterou o login ${nome} do app de notificação`);
      res.status(200).json({ alterado: true });
    } catch (error) {
      responderErro(res, error, "Erro ao alterar o login.");
    }
  }

  /** Exclui o login, os aparelhos e os avisos dele. */
  public async excluir(req: Request, res: Response) {
    try {
      const id = idDe(req);
      const [l] = await AppDataSource.query(`SELECT login FROM notificacao_app_logins WHERE id = ?`, [id]);
      if (!l) throw new ErroDeUso("Login não encontrado.");
      await AppDataSource.query(`DELETE FROM notificacao_app_logins WHERE id = ?`, [id]);
      notificacaoApp.desconectar(id);
      descreverAcao(req, `Excluiu o login ${l.login} do app de notificação`);
      res.status(200).json({ excluido: true });
    } catch (error) {
      responderErro(res, error, "Erro ao excluir o login.");
    }
  }

  /** Manda um aviso de teste, que some do app em 30 segundos. `conectados` = aparelhos que recebem na hora. */
  public async testar(req: Request, res: Response) {
    try {
      const id = idDe(req);
      const [l] = await AppDataSource.query(
        `SELECT login, ativo FROM notificacao_app_logins WHERE id = ?`,
        [id],
      );
      if (!l) throw new ErroDeUso("Login não encontrado.");
      if (!l.ativo) throw new ErroDeUso("Este login está desativado.");
      const sessoes = await AppDataSource.query(
        `SELECT id FROM notificacao_app_sessoes WHERE login_id = ?`,
        [id],
      );
      if (!sessoes.length) throw new ErroDeUso("Ninguém entrou no app com este login ainda.");
      await notificacaoApp.avisar(id, "Teste de notificação", "Se você está vendo isto, o app está funcionando.", null);
      const conectadas = notificacaoApp.sessoesConectadas();
      descreverAcao(req, `Mandou notificação de teste para ${l.login}`);
      res.status(200).json({ conectados: sessoes.filter((s: any) => conectadas.has(s.id)).length });
    } catch (error) {
      responderErro(res, error, "Erro ao mandar o teste.");
    }
  }

  // ---------- app do celular ----------

  /**
   * Entrada do app. Corpo: `{ login, senha, aparelho }`. Devolve o token do
   * aparelho e `ultimo`, o id do aviso mais recente (o app só mostra os seguintes).
   */
  public async entrar(req: Request, res: Response) {
    try {
      const login = normalizarLogin(req.body?.login);
      const senha = String(req.body?.senha ?? "");
      const [l] = await AppDataSource.query(
        `SELECT id, login, senha, ativo FROM notificacao_app_logins WHERE login = ? LIMIT 1`,
        [login],
      );
      const certa = await bcrypt.compare(senha, l?.senha ?? HASH_FALSO);
      if (!l || !certa || !l.ativo) {
        res.status(401).json({ message: "Login ou senha inválidos." });
        return;
      }
      const token = crypto.randomBytes(32).toString("hex");
      const agora = agoraMk();
      // App desinstalado sem sair: o aparelho some da lista depois de 60 dias parado.
      const conectadas = [0, ...notificacaoApp.sessoesConectadas()];
      await AppDataSource.query(
        `DELETE FROM notificacao_app_sessoes
          WHERE login_id = ? AND visto_em < ? AND id NOT IN (?)`,
        [l.id, agoraMk(new Date(Date.now() - 60 * 86_400_000)), conectadas],
      );
      await AppDataSource.query(
        `INSERT INTO notificacao_app_sessoes (login_id, token_hash, aparelho, criado_em, visto_em)
         VALUES (?, ?, ?, ?, ?)`,
        [l.id, hashDoToken(token), String(req.body?.aparelho || "Celular").slice(0, 100), agora, agora],
      );
      const [u] = await AppDataSource.query(
        `SELECT COALESCE(MAX(id), 0) AS ultimo FROM notificacao_app_avisos WHERE login_id = ?`,
        [l.id],
      );
      res.status(200).json({ token, login: l.login, ultimo: Number(u.ultimo) });
    } catch (error) {
      responderErro(res, error, "Erro ao entrar.");
    }
  }

  /** Canal aberto por onde os avisos chegam. `?depois=` é o último aviso já mostrado. */
  public eventos(req: Request, res: Response) {
    const depois = Number(req.query.depois);
    const { id, loginId } = req.sessaoApp!;
    notificacaoApp.conectar(loginId, id, Number.isInteger(depois) && depois > 0 ? depois : 0, res);
  }

  /** Últimos 50 avisos do login, do mais novo para o mais antigo, só de chamado aberto que ainda está com ele. O de teste sai em 30 s (`restam`). */
  public async avisos(req: Request, res: Response) {
    try {
      const avisos = await notificacaoApp.avisosDoLogin(req.sessaoApp!.loginId);
      res.status(200).json({ avisos });
    } catch (error) {
      responderErro(res, error, "Erro ao buscar os avisos.");
    }
  }

  /**
   * Chamado de um aviso, com o cadastro do cliente (endereço, contato, login e
   * senha PPPoE, rede) e as mensagens. Só abre enquanto o chamado estiver aberto
   * e com um dos técnicos do login: quem perdeu o chamado perde também os dados
   * do cliente. Concluído também não abre mais.
   */
  public async detalhes(req: Request, res: Response) {
    try {
      const c = await chamadoDoAviso(req);
      const [[cliente], mensagens] = await Promise.all([
        MkauthSource.query(
          `SELECT ${COLUNAS_DO_CLIENTE.map((x) => `\`${x}\``).join(", ")}
             FROM sis_cliente WHERE login = ? ORDER BY cli_ativado = 's' DESC LIMIT 1`,
          [c.login],
        ),
        MkauthSource.query(
          `SELECT msg, tipo, atendente, DATE_FORMAT(msg_data, '%d/%m/%Y %H:%i') AS data
             FROM sis_msg WHERE chamado = ? ORDER BY sis_msg.msg_data DESC, id DESC LIMIT 50`,
          [c.chamado],
        ),
      ]);
      res.status(200).json({
        titulo: c.nome || c.login || "Chamado",
        secoes: secoesDoChamado(c, cliente ?? null, mensagens.reverse()),
      });
    } catch (error) {
      responderErro(res, error, "Erro ao buscar o chamado.");
    }
  }

  /**
   * Marca como concluído o chamado de um aviso, igual ao botão da fila: ele fica
   * à espera de ser fechado pelo escritório. Corpo: `{ senha }`, a do login do app.
   */
  public async concluir(req: Request, res: Response) {
    try {
      const [l] = await AppDataSource.query(
        `SELECT login, senha FROM notificacao_app_logins WHERE id = ?`,
        [req.sessaoApp!.loginId],
      );
      if (!l || !(await bcrypt.compare(String(req.body?.senha ?? ""), l.senha))) {
        throw new ErroDeUso("Senha incorreta.");
      }
      const c = await chamadoDoAviso(req);
      const { ip } = autorDe(req);
      await marcarConcluido(Number(c.id), true, { usuario: l.login.slice(0, 20), ip }, " pelo app");
      res.status(200).json({ concluido: true });
    } catch (error) {
      responderErro(res, error, "Erro ao concluir o chamado.");
    }
  }

  /** Sai do app neste aparelho. */
  public async sair(req: Request, res: Response) {
    try {
      const { id, loginId } = req.sessaoApp!;
      await AppDataSource.query(`DELETE FROM notificacao_app_sessoes WHERE id = ?`, [id]);
      notificacaoApp.desconectar(loginId, id);
      res.status(200).json({ saiu: true });
    } catch (error) {
      responderErro(res, error, "Erro ao sair.");
    }
  }
}

export default new NotificacaoApp();
