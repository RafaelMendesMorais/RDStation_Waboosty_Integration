import { RdStationClient } from "../integrations/rdstation.client";
import { WaboostyClient } from "../integrations/waboosty.client";
import { LeadInput } from "../schemas/lead.schema";
import { WaboostyWebhookInput } from "../schemas/waboosty.schema";
import { processWebhookEvent } from "./webhook-events";

export class LeadService {
    static async sendToWaboosty(lead: LeadInput) {
        const { event_id, ...contact } = lead;
        await processWebhookEvent("rd", event_id, contact, () => WaboostyClient.createLead(contact));
    }

    static async updateLeadStatus(data: WaboostyWebhookInput) {
        const { event_id, rd_uuid, phone, status } = data;
        const update = rd_uuid ? { rd_uuid, status } : { phone, status };
        await processWebhookEvent("waboosty", event_id, update, () => RdStationClient.updateLeadStatus(data));
    }
}
