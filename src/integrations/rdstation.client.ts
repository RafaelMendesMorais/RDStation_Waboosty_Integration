import axios from "axios";
import { env } from "../config/env";
import { WaboostyWebhookInput } from "../schemas/waboosty.schema";
import { getRdAccessToken, invalidateRdAccessToken, RdAuthenticationError } from "./rdstation.auth";

export class RdStationClient {
    static async updateLeadStatus(lead: WaboostyWebhookInput) {
        const value = lead.rd_uuid ?? lead.phone;
        if (!value) throw new Error("Contato sem identificador");

        const identifier = `${lead.rd_uuid ? "uuid" : "phone"}:${encodeURIComponent(value)}`;
        const contactUrl = `${env.rdApiUrl}/platform/contacts/${identifier}`;
        const statusField = env.rdStatusField;

        async function sendUpdate(accessToken: string) {
            const response = await axios({
                method: statusField ? "PATCH" : "POST",
                url: statusField ? contactUrl : `${contactUrl}/tag`,
                data: statusField ? { [statusField]: lead.status } : { tags: [lead.status] },
                timeout: 5000,
                maxRedirects: 0,
                headers: { Authorization: `Bearer ${accessToken}` },
                validateStatus: status => (status >= 200 && status < 300) || status === 401
            });
            return response.status !== 401;
        }

        if (env.rdOauth) {
            const token = await getRdAccessToken(env.rdOauth);
            if (await sendUpdate(token.value)) return;

            const renewedToken = await getRdAccessToken(env.rdOauth, token);
            if (await sendUpdate(renewedToken.value)) return;
            invalidateRdAccessToken(renewedToken);
        } else if (await sendUpdate(env.rdApiToken)) {
            return;
        }

        throw new RdAuthenticationError("RD_CONTACT_UNAUTHORIZED", 401);
    }
}
