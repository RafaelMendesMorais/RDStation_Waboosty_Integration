import axios from "axios";
import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { RdAuthenticationError } from "../integrations/rdstation.auth";
import { WebhookEventError } from "../services/webhook-events";

export function errorMiddleware(err: unknown, req: Request, res: Response, next: NextFunction) {
    if (res.headersSent) return next(err);

    if (err instanceof ZodError) {
        return res.status(422).json({
            message: "Erro de validação",
            errors: err.issues.map(issue => ({
                field: issue.path.join("."),
                message: issue.message
            }))
        });
    }

    if (err instanceof WebhookEventError) {
        if (err.status === 503) res.setHeader("Retry-After", "1");
        return res.status(err.status).json({ message: err.message });
    }

    if (err instanceof RdAuthenticationError || axios.isAxiosError(err)) {
        const timeout = err.code === "ECONNABORTED" || err.code === "ETIMEDOUT";
        if (err instanceof RdAuthenticationError) {
            console.error("Falha na autenticação com a RD Station", err.code, err.upstreamStatus);
        } else {
            console.error("Falha na integração", req.path, err.response?.status ?? err.code);
        }
        return res.status(timeout ? 504 : 502).json({
            message: timeout ? "Tempo de resposta da integração excedido" : "Falha na integração externa"
        });
    }

    if (err instanceof Error && "type" in err) {
        switch (err.type) {
            case "entity.parse.failed":
                return res.status(400).json({ message: "JSON inválido" });
            case "entity.too.large":
                return res.status(413).json({ message: "Corpo da requisição muito grande" });
            case "charset.unsupported":
            case "encoding.unsupported":
                return res.status(415).json({ message: "Codificação da requisição não suportada" });
        }
    }

    console.error("Falha interna ao processar webhook", req.path);
    return res.status(500).json({ message: "Internal Server Error" });
}
