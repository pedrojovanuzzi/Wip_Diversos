# Wip Diversos

## Git e mensagem de commit

O usuário faz o git dele pelo GitHub Desktop: **não crie branch, não faça
commit, push nem PR**, a menos que ele peça na hora. Deixe as mudanças no
working tree.

Ao terminar uma tarefa que alterou arquivos, feche a resposta com dois blocos
de código prontos para colar no GitHub Desktop:

- **Summary**: uma linha em português, até ~70 caracteres.
- **Description**: o que mudou e por quê, em tópicos curtos (inclua o que
  ficou de fora de propósito e o resultado dos testes, se rodou).

## Frontend: só Next.js

O frontend é o Next.js em `frontend/app_nextjs`. O app React antigo
(`frontend/app`) foi removido depois da migração: não recrie nada lá nem
mantenha duas versões. Tela nova, componente, campo, botão, chamada de API,
regra de permissão, correção de bug e ajuste visual vão direto no Next.

- O nível de acesso da página fica no `requireUser(n)` do `page.tsx`, igual ao
  `protegido(n)` da rota no backend.
- Página nova entra também em `frontend/app_nextjs/testes/rotas.ts`, e os
  testes das páginas rodam com `npm run test:paginas` (em `frontend/app_nextjs`).

## Tema claro e escuro (Next)

O Next tem tema claro e escuro (botão no menu, cookie `tema`, classe `dark`
no `<html>`). **Toda tela, componente ou ajuste visual novo precisa funcionar
e ficar legível nos dois temas, na mesma tarefa.**

- As cores claras do Tailwind (`bg-white`, `bg-gray-50…300`, `text-gray-500…900`,
  `border-gray-*`, selos `bg-*-50/100/200` com `text-*-600…900`) e as cores
  hex em classe (`bg-[#f5f6f8]`) já viram escuras sozinhas pelo plugin
  `frontend/app_nextjs/tailwind.tema-escuro.ts`. Prefira essas classes.
- Quando a conversão automática não ficar boa, ajuste com `dark:` na própria
  classe (ex.: `bg-white dark:bg-slate-800`): ela ganha do plugin.
- Não ponha cor em `style={{ color/background }}`: estilo inline não troca
  com o tema. Use classe.
- MUI: use as cores do tema (`background.paper`, `divider`, `text.primary`,
  `action.hover`), nunca `bgcolor="white"` ou hex fixo claro.
- Documento que vai para PDF ou impressão (nota, recibo, relatório): classe
  `tema-claro` no bloco, para ficar sempre branco com letra preta.
- Elemento de fundo forte claro com letra escura (selo amarelo, por exemplo):
  classe `cor-fixa`, para o plugin não clarear a letra.
- Ao conferir uma tela nova, olhe nos dois temas (cookie `tema=escuro`).

## Documentação da API (Swagger / `docs/openapi.json`)

`docs/openapi.json` é a especificação OpenAPI do backend, **gerada do código**
por `backend/src/docs/openapi.ts` (prefixos do `app.ts` + cada rota de
`routes/*.ts`, com a portaria, uploads, parâmetros e o comentário acima da
rota). Com `API_DOCS=true` no `.env` o backend mostra o Swagger UI em
`/api/docs` (nunca em produção: a página não tem login).

**Sempre que criar, alterar, renomear ou remover rota, middleware de portaria
ou prefixo no `app.ts`, atualize a documentação na mesma tarefa:**

1. Escreva um comentário acima de cada rota nova dizendo o que ela faz (e, se
   for pública, por quê). Ele vira a descrição no Swagger.
2. Rode `npm run docs:openapi` (em `backend/`) e inclua o `docs/openapi.json`
   gerado na mudança.
3. Confira no fim com `npm run docs:openapi:check`.
4. Middleware de portaria novo precisa ser ensinado ao gerador (em
   `middlewareImportado` ou `classificar`, no `openapi.ts`, e no
   `securitySchemes` se for outra credencial). Se não, a rota aparece com
   "passa também por <nome>" em vez do nível certo: confira isso na saída.

## Mapa da fábrica (`docs/fabrica.html`)

`docs/fabrica.html` é um mapa interativo do repositório inteiro: telas do
Next e do app de localização, a portaria (guards), as rotas do
backend agrupadas por bairro, filas e jobs, bancos, serviços externos e
ferramentas. Pedidos de exemplo (login, WhatsApp, NFS-e, NFCom, Pix,
mensalidade de licença, localização, backup, portaria) andam por "esteiras" até o fim. Também está publicado como
artifact em https://claude.ai/artifact/QUUvHKw2PJg1m2XSrWChgS

**Sempre que criar, renomear ou remover algo no repositório, atualize o mapa
na mesma tarefa.** Isso vale para tela/página do Next, rota,
controller, service, middleware, fila BullMQ, agendamento cron, serviço
iniciado no `server.ts`, DataSource, integração externa ou script/ferramenta
nova. Depois de editar, republique o artifact na mesma URL (Artifact com `url`
acima), para o link continuar valendo.

Onde mexer, dentro do `<script>` do arquivo (seção DADOS):

- **`NEXT_SCREENS`** (`n_*`): uma linha por pasta de `frontend/app_nextjs/app`:
  `[pasta, nome, "caminho:nível ..." (nível do requireUser no page.tsx: pub, 0 = só login, 1/2/5), "ids das rotas que chama", quantos page.tsx buscam com apiFetch]`.
  Página nova no Next entra na pasta certa (ou numa linha nova) e também em
  `frontend/app_nextjs/testes/rotas.ts`. A posição é calculada pela ordem (grade de 4 colunas).
  O `n_server` (Servidor Next) fica fixo no topo da placa. O React foi removido:
  não existe mais `SCREENS` nem máquina `s_*`; telas dos pedidos são `n_*`.
- **`CTRLS`**: uma linha por arquivo de `backend/src/routes`:
  `[id, bairro, prefixo, nome, arquivo de rota, controllers, linhas, endpoints, portaria, bancos, externos, descrição]`.
  O bairro (`DIST`: equipe, fiscal, finan, atend, tv, rede) define a posição.
  Bairro com máquina nova pode precisar de placa maior em `PLATES`.
- **Bancos, saídas (`out_*`), segundo plano e ferramentas (`t_*`)**: blocos
  `add(...)` e listas próprias. `links` liga máquinas que não são rota.
- **Pedidos automáticos**: cada linha de `CTRLS` já vira um pedido sozinha
  (`autoMission`), usando a portaria, os bancos e os externos da linha. Rota
  com pedido guiado entra em `GUIDED_FOR`; o que roda ao clicar numa máquina
  que não é rota nem tela fica em `CLICK_MISSION`.
- **`MISSIONS`**: os pedidos guiados, passo a passo (`S(máquina, título, explicação,
  arquivo, linha)`). Se a mudança altera o caminho de um pedido, ajuste.
- **Números citados no texto**: quantidade de rotas, de pastas de tela do Next e de migrações,
  horários do cron, linhas/endpoints de cada rota e o tamanho dos
  controllers gigantes na trilha de estudo.
- **Números de linha**: os links apontam para `main` no GitHub com `#L<linha>`
  (0 = arquivo sem linha). Caminhos sem prefixo são relativos a `backend/src/`.
  Se a edição deslocar uma função citada, corrija o número.

Também são calculados sozinhos, a partir dos dados: os contadores do
cabeçalho, a legenda dos tipos de máquina, a lista "Escolher pedido" (guiados
e uma entrada por rota, com os totais de cada bairro), o selo de nível (PÚB/AUTH/N1/N2/N5, tirado da portaria da rota ou
dos níveis da tela), a barra de tamanho do controller e o minimapa. Os
textos fixos da trilha de estudo e do glossário continuam manuais.

As esteiras são desenhadas sozinhas a partir de `apis`, `dbs`, `ext`, `links`
e dos passos dos pedidos. Ao mexer em posições fixas, não sobreponha máquinas
nem placas. No fim, rode `node --check` no conteúdo do `<script>`.


