import axios, { AxiosError } from "axios";
import { env } from "../config/env";
import { LeadInput } from "../schemas/lead.schema";

export class WaboostyClient {
    static async createLead(lead: LeadInput) {
        const variables = [];
        if (lead.origem) variables.push({ name: "origem", content: lead.origem });
        if (lead.programa) variables.push({ name: "program", content: lead.programa });
        if (lead.rd_uuid) variables.push({ name: "rd_uuid", content: lead.rd_uuid });

        const timeout = 3500;
        const signal = AbortSignal.timeout(timeout);
        try {
            await axios.post(env.waBoostyWebhookUrl, {
                lead: { name: lead.name, phone: lead.phone, email: lead.email, variables }
            }, { timeout, signal, maxRedirects: 0 });
        } catch (error) {
            if (axios.isCancel(error) && signal.aborted) {
                throw new AxiosError("Tempo de resposta da Waboosty excedido", "ETIMEDOUT");
            }
            throw error;
        }
    }
}
