const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, rm, rmdir } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");

const rdSecret = "segredo-rd-exclusivo-para-testes-locais";
const waboostySecret = "segredo-waboosty-para-testes-locais";
const phone = "5511999990000";
const rd_uuid = "7f3079e8-cdd1-4dcb-9030-d453316d640d";
const lead = { name: "Ana Silva", phone };
const status = { rd_uuid, status: "fechado" };
const contactPath = "/platform/contacts/uuid:" + rd_uuid;

async function mockDestination(t, respond = (_call, res) => res.writeHead(200).end()) {
    const calls = [];
    const server = createServer(async (req, res) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const form = req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded");
        const body = form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
        const call = { method: req.method, url: req.url, auth: req.headers.authorization, body };
        calls.push(call);
        await respond(call, res);
    });

    server.listen(0, "127.0.0.1");
    t.after(() => new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
    }));
    await once(server, "listening");
    return { url: "http://127.0.0.1:" + server.address().port, calls };
}

async function startApp(t, destination, overrides = {}) {
    const launcher = [
        'const { app } = require(process.argv[1]);',
        'const server = app.listen(0, "127.0.0.1", () => process.send(server.address().port));'
    ].join("\n");
    const child = spawn(process.execPath, ["-e", launcher, require.resolve("../dist/app")], {
        env: {
            ...process.env,
            DOTENV_CONFIG_PATH: join(__dirname, "fixtures", "test.env"),
            PORT: "3333",
            NO_PROXY: "127.0.0.1",
            no_proxy: "127.0.0.1",
            RD_API_URL: destination.url,
            RD_API_TOKEN: "token-de-teste",
            RD_AUTH_URL: destination.url + "/auth/token",
            RD_CLIENT_ID: "",
            RD_CLIENT_SECRET: "",
            RD_REFRESH_TOKEN: "",
            RD_OAUTH_STATE_PATH: "",
            RD_STATUS_FIELD: "",
            RD_WEBHOOK_SECRET: rdSecret,
            WABOOSTY_WEBHOOK_SECRET: waboostySecret,
            WABOOSTY_WEBHOOK_URL: destination.url + "/leads",
            WEBHOOK_DB_PATH: ":memory:",
            ...overrides
        },
        stdio: ["ignore", "ignore", "pipe", "ipc"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    const closed = new Promise(resolve => child.once("close", resolve));
    const stop = () => {
        if (child.exitCode === null && child.signalCode === null) child.kill();
        return closed;
    };
    t.after(stop);

    const port = await new Promise((resolve, reject) => {
        child.once("message", resolve);
        child.once("error", reject);
        child.once("close", code => reject(new Error("Servidor encerrou com código " + code + "\n" + stderr)));
    });
    const base = "http://127.0.0.1:" + port;

    async function post(route, body, options = {}) {
        const { token = route === "rd" ? rdSecret : waboostySecret,
            contentType = "application/json", raw = false } = options;
        const headers = { "content-type": contentType };
        if (token !== null) headers["x-webhook-token"] = token;

        const response = await fetch(base + "/webhook/" + route, {
            method: "POST",
            headers,
            body: raw ? body : JSON.stringify(body)
        });
        return { status: response.status, headers: response.headers, body: await response.json() };
    }

    return { post, stop };
}

test("encaminha o lead plano e as variáveis à Waboosty", async t => {
    const destination = await mockDestination(t);
    const app = await startApp(t, destination);
    const res = await app.post("rd", {
        ...lead, email: "ana@example.com", origem: "landing-page", programa: "Engenharia", rd_uuid
    });

    assert.equal(res.status, 200);
    assert.deepEqual(destination.calls, [{
        method: "POST",
        url: "/leads",
        auth: undefined,
        body: {
            lead: {
                ...lead,
                email: "ana@example.com",
                variables: [
                    { name: "origem", content: "landing-page" },
                    { name: "program", content: "Engenharia" },
                    { name: "rd_uuid", content: rd_uuid }
                ]
            }
        }
    }]);
});

test("normaliza o payload nativo e reconhece o mesmo evento em um reenvio", async t => {
    const destination = await mockDestination(t);
    const app = await startApp(t, destination);
    const event = {
        event_type: "WEBHOOK.CONVERTED",
        entity_type: "CONTACT",
        event_identifier: "cadastro-pagina",
        event_timestamp: "2025-01-01T09:00:00.000-03:00",
        timestamp: "2025-01-01T09:00:01.000-03:00",
        contact: {
            uuid: rd_uuid,
            name: lead.name,
            mobile_phone: "(11) 99999-0000",
            funnel: { origin: "Busca paga" }
        }
    };

    assert.equal((await app.post("rd", event)).status, 200);
    assert.equal((await app.post("rd", { ...event, timestamp: "2025-01-01T09:00:30.000-03:00" })).status, 200);
    assert.equal(destination.calls.length, 1);
    assert.deepEqual(destination.calls[0].body.lead, {
        ...lead,
        variables: [{ name: "origem", content: "Busca paga" }, { name: "rd_uuid", content: rd_uuid }]
    });
});

test("adiciona tag por UUID sem telefone e preserva tags existentes", async t => {
    const tags = ["campanha", "segmentacao"];
    const destination = await mockDestination(t, (call, res) => {
        if (call.method === "POST" && call.url === contactPath + "/tag") tags.push(...call.body.tags);
        if (call.method === "PATCH") tags.splice(0, tags.length, ...call.body.tags);
        res.writeHead(200).end();
    });
    const app = await startApp(t, destination);

    assert.equal((await app.post("waboosty", status)).status, 200);
    assert.deepEqual(destination.calls, [{
        method: "POST", url: contactPath + "/tag", auth: "Bearer token-de-teste", body: { tags: ["fechado"] }
    }]);
    assert.deepEqual(tags, ["campanha", "segmentacao", "fechado"]);
});

test("normaliza telefone alternativo e valida o retorno", async t => {
    const destination = await mockDestination(t);
    const app = await startApp(t, destination);
    const valid = await app.post("waboosty", { phone: "+55 (11) 99999-0000", status: "fechado" });

    assert.equal(valid.status, 200);
    assert.equal(destination.calls[0].url, "/platform/contacts/phone:" + phone + "/tag");

    for (const payload of [{ status: "fechado" }, { status: "fechado", phone: "" }]) {
        assert.equal((await app.post("waboosty", payload)).status, 422);
    }

    const invalid = await app.post("waboosty", { ...status, status: "inexistente" });
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.errors[0].field, "status");
    assert.equal(destination.calls.length, 1);
});

test("atualiza apenas o campo personalizado quando configurado", async t => {
    const destination = await mockDestination(t);
    const app = await startApp(t, destination, { RD_STATUS_FIELD: "cf_status_comercial" });

    assert.equal((await app.post("waboosty", status)).status, 200);
    assert.deepEqual(destination.calls, [{
        method: "PATCH",
        url: contactPath,
        auth: "Bearer token-de-teste",
        body: { cf_status_comercial: "fechado" }
    }]);
});

test("autentica cada rota antes de ler o JSON", async t => {
    const destination = await mockDestination(t);
    const app = await startApp(t, destination);

    assert.equal((await app.post("rd", "{", { token: null, raw: true })).status, 401);
    assert.equal((await app.post("rd", lead, { token: waboostySecret })).status, 401);
    assert.equal((await app.post("waboosty", status, { token: rdSecret })).status, 401);
    assert.equal(destination.calls.length, 0);
});

test("responde com erros do corpo sem chamar os destinos", async t => {
    const destination = await mockDestination(t);
    const app = await startApp(t, destination);

    assert.equal((await app.post("rd", "{", { raw: true })).status, 400);
    assert.equal((await app.post("rd", { ...lead, name: "x".repeat(105_000) })).status, 413);
    assert.equal((await app.post("rd", lead, { contentType: "text/plain" })).status, 415);
    assert.equal((await app.post("rd", lead, { contentType: "application/json; charset=iso-8859-1" })).status, 415);
    assert.equal((await app.post("rd", { ...lead, phone: "não é telefone" })).status, 422);
    assert.equal(destination.calls.length, 0);
});

test("retorna 502 quando qualquer destino rejeita a requisição", async t => {
    const destination = await mockDestination(t, (_call, res) => res.writeHead(503).end());
    const app = await startApp(t, destination);

    assert.equal((await app.post("waboosty", status)).status, 502);
    assert.equal((await app.post("rd", lead)).status, 502);
    assert.equal(destination.calls.length, 2);
});

test("retorna 504 quando a Waboosty não responde dentro do prazo", { timeout: 10_000 }, async t => {
    const destination = await mockDestination(t, () => {});
    const app = await startApp(t, destination);

    assert.equal((await app.post("rd", lead)).status, 504);
    assert.equal(destination.calls.length, 1);
});

test("aceita reentrega após falha e bloqueia reaproveitamento do ID", async t => {
    let upstreamStatus = 503;
    const destination = await mockDestination(t, (_call, res) => res.writeHead(upstreamStatus).end());
    const app = await startApp(t, destination);
    const event = { ...lead, event_id: "evento-com-falha-no-destino" };

    assert.equal((await app.post("rd", event)).status, 502);
    upstreamStatus = 200;
    assert.equal((await app.post("rd", event)).status, 200);
    assert.equal((await app.post("rd", event)).status, 200);
    assert.equal((await app.post("rd", { ...event, name: "Bruna Silva" })).status, 409);
    assert.equal(destination.calls.length, 2);

    assert.equal((await app.post("waboosty", { ...status, event_id: event.event_id })).status, 200);
    assert.equal(destination.calls.length, 3);
});

test("coordena entregas concorrentes do mesmo evento", { timeout: 10_000 }, async t => {
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const destination = await mockDestination(t, async (_call, res) => {
        started.resolve();
        await release.promise;
        res.writeHead(200).end();
    });
    const app = await startApp(t, destination);
    const event = { ...lead, event_id: "evento-concorrente" };
    const first = app.post("rd", event);

    try {
        await Promise.race([started.promise, first.then(res => {
            assert.fail("A primeira entrega terminou antes de consultar o destino. HTTP " + res.status);
        })]);
        const duplicate = await app.post("rd", event);
        assert.equal(duplicate.status, 503);
        assert.ok(duplicate.headers.get("retry-after"));
        assert.equal(destination.calls.length, 1);
    } finally {
        release.resolve();
    }
    assert.equal((await first).status, 200);
    assert.equal((await app.post("rd", event)).status, 200);
    assert.equal(destination.calls.length, 1);
});

test("reconhece evento concluído após reiniciar o processo", async t => {
    const directory = await mkdtemp(join(tmpdir(), "rdstation-webhooks-test-"));
    const dbPath = join(directory, "webhook-events.sqlite");
    const processes = [];
    t.after(async () => {
        await Promise.all(processes.map(app => app.stop()));
        for (const suffix of ["", "-shm", "-wal"]) await rm(dbPath + suffix, { force: true });
        await rmdir(directory);
    });
    const destination = await mockDestination(t);
    const config = { WEBHOOK_DB_PATH: dbPath };
    const event = { ...lead, event_id: "evento-persistente" };
    const first = await startApp(t, destination, config);
    processes.push(first);

    assert.equal((await first.post("rd", event)).status, 200);
    await first.stop();
    const second = await startApp(t, destination, config);
    processes.push(second);

    assert.equal((await second.post("rd", event)).status, 200);
    assert.equal(destination.calls.length, 1);
});

test("renova OAuth após 401 e reaproveita as credenciais entre chamadas e processos", async t => {
    const directory = await mkdtemp(join(tmpdir(), "rdstation-oauth-test-"));
    const statePath = join(directory, "oauth-state.json");
    t.after(async () => {
        await rm(statePath, { force: true });
        await rmdir(directory);
    });
    let refreshCount = 0;
    const destination = await mockDestination(t, (call, res) => {
        if (call.url === "/auth/token") {
            refreshCount++;
            res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
                access_token: "access-" + refreshCount,
                refresh_token: "refresh-" + refreshCount,
                expires_in: 3600
            }));
            return;
        }
        res.writeHead(call.auth === "Bearer access-1" ? 401 : 200).end();
    });
    const config = {
        RD_API_TOKEN: "",
        RD_CLIENT_ID: "cliente-teste",
        RD_CLIENT_SECRET: "segredo-cliente-teste",
        RD_REFRESH_TOKEN: "refresh-inicial",
        RD_OAUTH_STATE_PATH: statePath
    };
    const app = await startApp(t, destination, config);

    assert.equal((await app.post("waboosty", status)).status, 200);
    assert.equal((await app.post("waboosty", { ...status, status: "em_negociacao" })).status, 200);
    assert.deepEqual(destination.calls.map(call => call.url), [
        "/auth/token", contactPath + "/tag", "/auth/token", contactPath + "/tag", contactPath + "/tag"
    ]);
    assert.deepEqual(destination.calls[0].body, {
        grant_type: "refresh_token",
        client_id: "cliente-teste",
        client_secret: "segredo-cliente-teste",
        refresh_token: "refresh-inicial"
    });
    assert.equal(destination.calls[2].body.refresh_token, "refresh-1");
    assert.deepEqual(destination.calls.filter(call => call.url !== "/auth/token").map(call => call.auth), [
        "Bearer access-1", "Bearer access-2", "Bearer access-2"
    ]);

    await app.stop();
    const restarted = await startApp(t, destination, config);
    const results = await Promise.all([
        restarted.post("waboosty", status),
        restarted.post("waboosty", { ...status, status: "em_negociacao" })
    ]);
    assert.deepEqual(results.map(res => res.status), [200, 200]);
    const afterRestart = destination.calls.slice(5);
    assert.deepEqual(afterRestart.map(call => call.url), ["/auth/token", contactPath + "/tag", contactPath + "/tag"]);
    assert.equal(afterRestart[0].body.refresh_token, "refresh-2");
    assert.ok(afterRestart.slice(1).every(call => call.auth === "Bearer access-3"));
});
