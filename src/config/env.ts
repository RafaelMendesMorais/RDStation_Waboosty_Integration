import "dotenv/config";
import { z } from "zod";

const httpUrl = z.url({ protocol: /^https?$/ });
const optionalText = z.string().trim().optional().transform(value => value || undefined);
const webhookSecret = z.string().regex(/^[!-~]{32,}$/);
const oauthFields = ["RD_CLIENT_ID", "RD_CLIENT_SECRET", "RD_REFRESH_TOKEN"] as const;

const configuration = z.object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3333),
    RD_API_URL: httpUrl.default("https://api.rd.services"),
    RD_API_TOKEN: optionalText,
    RD_CLIENT_ID: optionalText,
    RD_CLIENT_SECRET: optionalText,
    RD_REFRESH_TOKEN: optionalText,
    RD_AUTH_URL: optionalText.pipe(httpUrl.default("https://api.rd.services/auth/token")),
    RD_OAUTH_STATE_PATH: optionalText.pipe(z.string().default("data/rd-oauth.json")),
    RD_STATUS_FIELD: optionalText.pipe(z.string().regex(/^cf_[a-z0-9_]+$/).optional()),
    RD_WEBHOOK_SECRET: webhookSecret,
    WABOOSTY_WEBHOOK_SECRET: webhookSecret,
    WABOOSTY_WEBHOOK_URL: httpUrl,
    WEBHOOK_DB_PATH: optionalText.pipe(z.string().default("data/webhook-events.sqlite"))
}).superRefine((values, context) => {
    if (values.RD_WEBHOOK_SECRET === values.WABOOSTY_WEBHOOK_SECRET) {
        context.addIssue({ code: "custom", path: ["WABOOSTY_WEBHOOK_SECRET"] });
    }

    if (oauthFields.some(field => values[field])) {
        for (const field of oauthFields) {
            if (!values[field]) context.addIssue({ code: "custom", path: [field] });
        }
    } else if (!values.RD_API_TOKEN) {
        context.addIssue({ code: "custom", path: ["RD_API_TOKEN"] });
    }
}).safeParse(process.env);

if (!configuration.success) {
    const fields = configuration.error.issues.map(issue => issue.path.join("."));
    throw new Error(`Confira as variáveis de ambiente: ${fields.join(", ")}`);
}

const values = configuration.data;
const rdAuthentication = values.RD_CLIENT_ID && values.RD_CLIENT_SECRET && values.RD_REFRESH_TOKEN
    ? {
        rdOauth: {
            clientId: values.RD_CLIENT_ID,
            clientSecret: values.RD_CLIENT_SECRET,
            refreshToken: values.RD_REFRESH_TOKEN,
            url: values.RD_AUTH_URL,
            statePath: values.RD_OAUTH_STATE_PATH
        },
        rdApiToken: undefined
    }
    : { rdOauth: undefined, rdApiToken: values.RD_API_TOKEN! };

export const env = {
    port: values.PORT,
    rdApiUrl: values.RD_API_URL.replace(/\/+$/, ""),
    ...rdAuthentication,
    rdStatusField: values.RD_STATUS_FIELD,
    rdWebhookSecret: values.RD_WEBHOOK_SECRET,
    waboostyWebhookSecret: values.WABOOSTY_WEBHOOK_SECRET,
    waBoostyWebhookUrl: values.WABOOSTY_WEBHOOK_URL,
    webhookDbPath: values.WEBHOOK_DB_PATH
};
