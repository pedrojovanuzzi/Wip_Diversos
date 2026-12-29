/**
 * Monta a tela do chamado no app dos técnicos. Vai pronta (seções e campos com
 * rótulo), para dar para acrescentar um dado sem instalar outro APK.
 *
 * Vão o login e a senha PPPoE, que o técnico usa para configurar o roteador. De
 * propósito não vão CPF, RG, e-mail nem dados financeiros.
 */

export interface CampoDoApp {
  rotulo: string;
  valor: string;
  /** Toque no campo: "fone" disca `alvo`; "mapa" abre `alvo` no Google Maps. */
  tipo: "texto" | "fone" | "mapa";
  alvo: string | null;
}

export interface SecaoDoApp {
  titulo: string;
  campos: CampoDoApp[];
}

/** Colunas do sis_cliente que o app mostra. */
export const COLUNAS_DO_CLIENTE = [
  "nome", "login", "senha", "cli_ativado", "bloqueado", "plano", "contrato", "obs",
  "endereco", "numero", "complemento", "bairro", "cidade", "estado", "cep", "coordenadas",
  "endereco_res", "numero_res", "complemento_res", "bairro_res", "cidade_res", "estado_res", "cep_res",
  "fone", "celular", "celular2",
  "caixa_herm", "porta_splitter", "porta_olt", "armario_olt", "onu_ont", "mac_serial", "mac", "ip",
  "equipamento", "comodato", "ssid",
];

const limpo = (v: unknown) => {
  const s = String(v ?? "").trim();
  return s === "0" || s === "-" || s.toLowerCase() === "null" ? "" : s;
};

const ACENTOS: Record<string, string> = {
  acute: "\u0301", grave: "\u0300", circ: "\u0302", tilde: "\u0303", uml: "\u0308", cedil: "\u0327",
};

/** Mensagem do MK-Auth (pode vir com HTML) em texto puro. */
export const textoPuro = (v: unknown) =>
  String(v ?? "")
    .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    // &ccedil;, &atilde;, &eacute;... -> letra + acento.
    .replace(/&([a-z])(acute|grave|circ|tilde|uml|cedil);/gi, (_, letra, acento) =>
      (letra + ACENTOS[acento.toLowerCase()]).normalize("NFC"))
    .replace(/&#(\d{1,6});/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function endereco(c: Record<string, unknown>, sufixo: "" | "_res") {
  const de = (campo: string) => limpo(c[campo + sufixo]);
  const rua = [de("endereco"), de("numero")].filter(Boolean).join(", ");
  if (!rua) return null;
  const cidade = [de("cidade"), de("estado")].filter(Boolean).join(" - ");
  return {
    texto: [rua, de("complemento"), de("bairro"), cidade, de("cep") && `CEP ${de("cep")}`]
      .filter(Boolean)
      .join("\n"),
    // Sem o complemento, que atrapalha a busca no mapa.
    busca: [rua, de("bairro"), cidade, de("cep")].filter(Boolean).join(", "),
  };
}

/** "-22.31, -49.06" -> "-22.31,-49.06"; null se não forem coordenadas. */
function coordenadas(v: unknown) {
  const m = limpo(v).match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  return m && (Number(m[1]) || Number(m[2])) ? `${m[1]},${m[2]}` : null;
}

export interface EnderecoDoCliente {
  rotulo: string;
  /** Endereço completo, uma parte por linha. */
  texto: string;
  /** O que procurar no Google Maps. */
  busca: string;
}

/** Endereços do cadastro: o principal, o outro (se for diferente) e o GPS. */
export function enderecosDoCliente(c: Record<string, unknown>): EnderecoDoCliente[] {
  const principal = endereco(c, "");
  const outro = endereco(c, "_res");
  const gps = coordenadas(c.coordenadas);
  const lista: EnderecoDoCliente[] = [];
  if (principal) lista.push({ rotulo: "Endereço", ...principal });
  if (outro && outro.busca.toLowerCase() !== principal?.busca.toLowerCase()) {
    lista.push({ rotulo: principal ? "Outro endereço do cadastro" : "Endereço", ...outro });
  }
  if (gps) lista.push({ rotulo: "Localização (GPS)", texto: gps, busca: gps });
  return lista;
}

export function secoesDoChamado(
  chamado: Record<string, unknown>,
  cliente: Record<string, unknown> | null,
  mensagens: { msg: unknown; tipo: unknown; atendente: unknown; data: unknown }[],
): SecaoDoApp[] {
  const campo = (rotulo: string, valor: unknown): CampoDoApp => ({
    rotulo, valor: limpo(valor), tipo: "texto", alvo: null,
  });
  // Fica na tela mesmo vazio (e mostra o 0), para o técnico saber que falta no cadastro.
  const sempre = (rotulo: string, valor: unknown): CampoDoApp => ({
    ...campo(rotulo, null), valor: String(valor ?? "").trim() || "Não informado no cadastro",
  });
  const secoes: SecaoDoApp[] = [
    {
      titulo: "Chamado",
      campos: [
        campo("Assunto", chamado.assunto),
        campo("Situação", chamado.status),
        campo("Prioridade", chamado.prioridade),
        campo("Visita", chamado.visita),
        campo("Aberto em", chamado.abertura),
        campo("Número", chamado.chamado),
      ],
    },
  ];

  if (cliente) {
    const c = cliente;
    const enderecos = enderecosDoCliente(c).map(
      (e): CampoDoApp => ({ rotulo: e.rotulo, valor: e.texto, tipo: "mapa", alvo: e.busca }),
    );

    const fones = new Map<string, CampoDoApp>();
    for (const [rotulo, v] of [["Celular", c.celular], ["Celular 2", c.celular2], ["Telefone", c.fone]] as const) {
      const digitos = limpo(v).replace(/\D/g, "");
      if (digitos.length >= 8 && !fones.has(digitos)) {
        fones.set(digitos, { rotulo, valor: limpo(v), tipo: "fone", alvo: digitos });
      }
    }

    secoes.push(
      { titulo: "Endereço", campos: enderecos },
      { titulo: "Contato", campos: [campo("Cliente", c.nome), ...fones.values()] },
      {
        titulo: "Acesso do cliente (PPPoE)",
        campos: [sempre("Login", c.login), sempre("Senha", c.senha)],
      },
      {
        titulo: "Rede",
        campos: [
          sempre("Caixa (CTO)", c.caixa_herm),
          sempre("Splitter (porta)", c.porta_splitter),
          campo("Porta da OLT", c.porta_olt),
          campo("Armário da OLT", c.armario_olt),
          campo("ONU/ONT", c.onu_ont),
          campo("Serial", c.mac_serial),
          campo("MAC", c.mac),
          campo("IP", c.ip),
        ],
      },
      {
        titulo: "Cadastro",
        campos: [
          campo("Plano", c.plano),
          campo("Contrato", c.contrato),
          campo("Equipamento", c.equipamento),
          campo("Comodato", c.comodato),
          campo("Wi-Fi (SSID)", c.ssid),
          campo("Cadastro", c.cli_ativado === "s" ? "Ativo" : "Desativado"),
          campo("Bloqueado", c.bloqueado === "sim" ? "Sim" : "Não"),
          campo("Observações", textoPuro(c.obs)),
        ],
      },
    );
  }

  secoes.push({
    titulo: "Mensagens",
    campos: mensagens.map((m) =>
      campo(
        `${m.tipo === "provedor" ? limpo(m.atendente) || "Provedor" : "Cliente"} · ${m.data ?? ""}`,
        textoPuro(m.msg),
      ),
    ),
  });

  return secoes
    .map((s) => ({ ...s, campos: s.campos.filter((x) => x.valor) }))
    .filter((s) => s.campos.length);
}
