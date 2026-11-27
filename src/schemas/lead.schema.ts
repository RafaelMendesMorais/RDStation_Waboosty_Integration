import { createHash } from "node:crypto";
import { z } from "zod";
import { brazilianPhone, normalizeBrazilianPhone, rdContactUuid, webhookEventId } from "./webhook.schema";

const nativeEventPrefix = "rd-native:";
const leadDataSchema = z.object({
    rd_uuid: rdContactUuid.optional(),
    name: z.string().trim().min(2, "Nome muito curto"),
    email: z.email("Email inválido").optional(),
    phone: brazilianPhone,
    origem: z.string().trim().min(2, "Origem inválida").optional(),
    programa: z.string().trim().min(2, "Programa inválido").optional(),
    event_id: webhookEventId.optional()
});

export const LeadSchema = leadDataSchema.extend({
    event_id: webhookEventId.refine(id => !id.startsWith(nativeEventPrefix), "Prefixo de evento reservado").optional()
});

const nativeWebhookSchema = z.object({
    event_type: z.enum(["WEBHOOK.CONVERTED", "WEBHOOK.MARKED_OPPORTUNITY"]).optional(),
    event_identifier: z.string().trim().min(1).optional(),
    event_timestamp: z.iso.datetime({ offset: true }).optional(),
    contact: z.object({
        uuid: rdContactUuid,
        name: z.string(),
        email: z.string().nullish(),
        mobile_phone: z.string().nullish(),
        personal_phone: z.string().nullish(),
        funnel: z.object({ origin: z.string().nullish() }).nullish()
    })
}).transform<unknown>(({ event_type, event_identifier, event_timestamp, contact }) => {
    const identity = [event_type, contact.uuid, event_timestamp, event_identifier ?? null];
    const eventId = event_type && event_timestamp
        ? nativeEventPrefix + createHash("sha256").update(JSON.stringify(identity)).digest("hex")
        : undefined;

    return {
        rd_uuid: contact.uuid,
        name: contact.name,
        email: contact.email?.trim() || undefined,
        phone: normalizeBrazilianPhone(contact.mobile_phone) ?? normalizeBrazilianPhone(contact.personal_phone),
        origem: contact.funnel?.origin?.trim() || undefined,
        event_id: eventId
    };
}).pipe(leadDataSchema);

export const rdWebhookSchema = z.unknown().transform((body, ctx) => {
    const isNative = body !== null && typeof body === "object"
        && "contact" in body && !("name" in body) && !("phone" in body);
    const result = (isNative ? nativeWebhookSchema : LeadSchema).safeParse(body);
    if (result.success) return result.data;

    for (const issue of result.error.issues) {
        ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    }
    return z.NEVER;
});

export type LeadInput = z.infer<typeof LeadSchema>;
