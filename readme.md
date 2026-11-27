# Integração RD Station Marketing e Waboosty

API com Node.js, Express e TypeScript. Encaminha leads da RD Station Marketing à Waboosty e registra na RD o status recebido da Waboosty. As rotas confirmam o processamento depois que o destino aceita a operação.

## Rodar localmente

Use Node.js 22.13 ou posterior na linha 22, ou Node.js 24. Execute no PowerShell.

```powershell
npm ci
Copy-Item .env.example .env
node -p "require('node:crypto').randomBytes(32).toString('hex')"
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Preencha o `.env` com as credenciais e um segredo diferente por webhook. Rode `npm run dev`. A porta padrão é `3333` e `GET /healthz` indica que o processo HTTP está respondendo.

| Variável | Uso |
| --- | --- |
| `PORT` | Porta HTTP. Padrão `3333`. |
| `RD_API_URL` | Base da API de contatos. Padrão `https://api.rd.services`. |
| `RD_CLIENT_ID`, `RD_CLIENT_SECRET`, `RD_REFRESH_TOKEN` | Credenciais OAuth da RD Station Marketing. Preencha as três para habilitar a renovação automática. |
| `RD_AUTH_URL` | URL de renovação OAuth. Padrão `https://api.rd.services/auth/token`. |
| `RD_OAUTH_STATE_PATH` | Arquivo que guarda o refresh token quando a RD o rotaciona. Padrão `data/rd-oauth.json`. |
| `RD_API_TOKEN` | Token de acesso para instalações que gerenciam a renovação externamente. Usado quando o trio OAuth está vazio. |
| `RD_STATUS_FIELD` | Identificador de um campo personalizado existente na RD, como `cf_status_comercial`. Se vazio, os status são acrescentados como tags. |
| `WABOOSTY_WEBHOOK_URL` | URL completa que recebe os leads na Waboosty. |
| `RD_WEBHOOK_SECRET`, `WABOOSTY_WEBHOOK_SECRET` | Segredos distintos para autenticar cada emissor. Use ao menos 32 caracteres por segredo. |
| `WEBHOOK_DB_PATH` | Arquivo SQLite com o registro de eventos. Padrão `data/webhook-events.sqlite`. Use `:memory:` em testes locais. |

Na primeira chamada com OAuth, a integração solicita o access token. Ele é reutilizado até perto da expiração. Em caso de `401` na operação de contato, a integração renova o token e tenta a operação uma vez. Se gerenciar um `RD_API_TOKEN` externamente, forneça o novo valor antes de seu vencimento e reinicie o processo para recarregá-lo. [Autenticação da RD Station Marketing](https://developers.rdstation.com/reference/autentica%C3%A7%C3%A3o) · [Renovação OAuth](https://developers.rdstation.com/reference/atualizar-access-token)

## Configurar os webhooks

Inclua `Content-Type: application/json` e envie o segredo do emissor no cabeçalho `X-Webhook-Token`. A rota `/webhook/rd` usa `RD_WEBHOOK_SECRET`. A rota `/webhook/waboosty` usa `WABOOSTY_WEBHOOK_SECRET`. Se o emissor não puder configurar o cabeçalho, encaminhe a entrega por uma automação ou gateway que valide a origem e então acrescente o segredo. Use HTTPS em produção e limite o acesso ao serviço conforme a topologia do deploy.

### `POST /webhook/rd`

A rota aceita o formato plano abaixo. Envie o telefone com DDI `55` e DDD, somente dígitos. E-mail, origem, programa e UUID do contato são opcionais. Use um `event_id` estável para cada evento, repetindo o mesmo valor nas retentativas.

```json
{
  "event_id": "conversao-2026-11-123",
  "name": "Ana Silva",
  "phone": "5511999990000",
  "email": "ana@example.com",
  "origem": "landing-page",
  "programa": "Engenharia",
  "rd_uuid": "7f3079e8-cdd1-4dcb-9030-d453316d640d"
}
```

A rota também aceita o webhook nativo da RD Marketing com os dados dentro de `contact`. Usa o celular ou telefone do contato, normalizado para dígitos com DDI `55`, e mapeia `contact.funnel.origin` quando disponível. Para encaminhar `programa` no formato plano, mapeie o campo da sua conta na automação. [Payload nativo da RD Station Marketing](https://developers.rdstation.com/reference/webhooks-payload-mkt)

`origem`, `program` e `rd_uuid` seguem em `lead.variables` na Waboosty quando preenchidos. Configure a Waboosty para devolver `rd_uuid` e o identificador estável do evento de status, quando disponível.

### `POST /webhook/waboosty`

Envie o novo status mais o UUID ou telefone do contato. O UUID tem preferência. Se usar telefone, o serviço normaliza a formatação brasileira antes de usar o identificador `phone:`.

```json
{
  "event_id": "status-456",
  "status": "fechado",
  "rd_uuid": "7f3079e8-cdd1-4dcb-9030-d453316d640d"
}
```

Os status aceitos são `em_negociacao`, `nao_respondeu`, `busca_outra_solucao`, `achou_caro` e `fechado`.

Por padrão, a aplicação usa `POST /tag` para acrescentar o status e preservar as tags já presentes. As tags de status anteriores também permanecem. Para guardar um único status atual, crie um campo personalizado de texto na RD, configure `RD_STATUS_FIELD` e aponte para ele as automações que dependem dessa informação. Nesse modo, a aplicação atualiza somente o campo configurado. [Adicionar tags](https://developers.rdstation.com/reference/post_platform-contacts-identifier-value-tag-1) · [Campos personalizados](https://developers.rdstation.com/reference/campos-personalizados)

## Entrega e operação

Entregas concluídas com `event_id` são reconhecidas por sete dias. No webhook nativo, a chave é derivada do tipo, do horário de ocorrência, do UUID do contato e do identificador do evento quando presente. A chave nativa exige tipo e horário de ocorrência. Para os formatos planos que omitem `event_id`, cada entrega é encaminhada. Use um identificador por ocorrência, porque um mesmo contato pode gerar vários eventos válidos.

O SQLite guarda os hashes necessários para identificar uma reentrega. Use um volume local persistente e com acesso restrito para `WEBHOOK_DB_PATH` e `RD_OAUTH_STATE_PATH`. Esta configuração foi pensada para uma instância. Um timeout pode acontecer depois de o destino processar o pedido. A deduplicação local registra o sucesso após a confirmação do destino, então esse caso ainda pode gerar uma segunda entrega. A chamada à Waboosty tem prazo de 3,5 segundos para deixar margem dentro do limite de resposta da RD. [Retentativas da RD Station](https://developers.rdstation.com/reference/retries-logic)

| Resposta | Significado |
| --- | --- |
| `200` | O destino aceitou a operação ou o evento idêntico já foi concluído. |
| `400` | JSON malformado. |
| `401` | Segredo do webhook inválido ou ausente. |
| `409` | O mesmo ID já está em processamento ou foi concluído com conteúdo diferente. |
| `413` | Corpo acima de 100 KiB. |
| `415` | Tipo ou codificação do corpo incompatível. Envie JSON UTF-8 sem compressão. |
| `422` | Os dados falharam na validação. O campo `errors` indica o que corrigir. |
| `502` | Falha ao chamar o serviço externo. |
| `503` | O mesmo evento ainda está em processamento. A resposta inclui `Retry-After`. |
| `504` | O serviço externo excedeu o timeout. |

## Testar e compilar

`npm test` compila o TypeScript e roda testes HTTP com destinos locais simulados. O GitHub Actions testa as linhas 22 e 24 do Node.js e verifica as dependências de produção com `npm audit`.

Para executar a versão compilada, rode `npm run build` e depois `npm start`. Antes de conectar leads reais, valide em homologação as duas entregas, a propagação de `rd_uuid`, o formato de telefone e as permissões do aplicativo RD Station.
