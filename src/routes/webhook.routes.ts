import { json, RequestHandler, Router } from "express";
import { env } from "../config/env";
import { receiveRdWebhook } from "../controllers/rd.controller";
import { receiveWaboostyWebhook } from "../controllers/waboosty.controller";
import { requireWebhookToken } from "../middlewares/webhook-auth.middleware";

const router = Router();
const parseJson = json({ limit: "100kb", inflate: false });

const requireJson: RequestHandler = (req, res, next) => {
    if (!req.is("application/json")) {
        res.status(415).json({ message: "Use Content-Type: application/json" });
        return;
    }
    next();
};

router.post("/rd", requireWebhookToken(env.rdWebhookSecret), requireJson, parseJson, receiveRdWebhook);
router.post("/waboosty", requireWebhookToken(env.waboostyWebhookSecret), requireJson, parseJson, receiveWaboostyWebhook);

export default router;
