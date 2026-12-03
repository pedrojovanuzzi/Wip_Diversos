# Wip Diversos

## React e Next.js andam juntos

O sistema está migrando do React (`frontend/app`) para o Next.js
(`frontend/app_nextjs`). **A partir de agora, toda adição ou mudança feita no
React deve ser feita também no Next.js, na mesma tarefa**, para as duas versões
continuarem sincronizadas. Isso vale para tela nova, componente, campo,
botão, chamada de API, regra de permissão, correção de bug e ajuste visual.
Se a página ainda não existir no Next, avise em vez de pular em silêncio.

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
React, do Next e do app de localização, a portaria (guards), as 38 rotas do
backend agrupadas por bairro, filas e jobs, bancos, serviços externos e
ferramentas. Pedidos de exemplo (login, WhatsApp, NFS-e, NFCom, Pix,
mensalidade de licença, localização, backup, portaria) andam por "esteiras" até o fim. Também está publicado como
artifact em https://claude.ai/artifact/QUUvHKw2PJg1m2XSrWChgS

**Sempre que criar, renomear ou remover algo no repositório, atualize o mapa
na mesma tarefa.** Isso vale para tela/página (React ou Next), rota,
controller, service, middleware, fila BullMQ, agendamento cron, serviço
iniciado no `server.ts`, DataSource, integração externa ou script/ferramenta
nova. Depois de editar, republique o artifact na mesma URL (Artifact com `url`
acima), para o link continuar valendo.

Onde mexer, dentro do `<script>` do arquivo (seção DADOS):

- **`SCREENS`**: uma linha por pasta de `frontend/app/src/pages`:
  `[pasta, nome, "caminho:nível ..." (nível do App.tsx ou pub), "ids das rotas que chama"]`.
  A posição é calculada pela ordem (grade de 4 colunas).
- **`NEXT_SCREENS`** (`n_*`): uma linha por pasta de `frontend/app_nextjs/app`:
  `[pasta, nome, "caminho:nível ..." (nível do requireUser no page.tsx: pub, 0 = só login, 1/2/5), "ids das rotas que chama", quantos page.tsx buscam com apiFetch]`.
  Página nova no Next entra na pasta certa (ou numa linha nova) e também em
  `frontend/app_nextjs/testes/rotas.ts`. O `n_server` (Servidor Next) fica fixo no topo da placa.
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
- **Números citados no texto**: 38 rotas, 34 pastas de tela, 94 migrações,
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


