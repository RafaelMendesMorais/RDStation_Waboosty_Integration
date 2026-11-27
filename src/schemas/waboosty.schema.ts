import { z } from "zod";
import { normalizeBrazilianPhone, rdContactUuid, webhookEventId } from "./webhook.schema";

export const waboostyWebhookSchema = z.object({
    rd_uuid: rdContactUuid.optional(),
    phone: z.string().optional(),
    status: z.enum([
        "em_negociacao",
        "nao_respondeu",
        "busca_outra_solucao",
        "achou_caro",
        "fechado"
    ]),
    event_id: webhookEventId.optional()
}).transform((update, ctx) => {
    const phone = normalizeBrazilianPhone(update.phone);
    if (!update.rd_uuid && !phone) {
        ctx.addIssue({ code: "custom", path: ["phone"], message: "Informe um telefone brasileiro válido ou o UUID da RD" });
        return z.NEVER;
    }

    return { ...update, phone };
});

export type WaboostyWebhookInput = z.infer<typeof waboostyWebhookSchema>;
