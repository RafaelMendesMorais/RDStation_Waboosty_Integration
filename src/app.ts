import express from "express";
import { errorMiddleware } from "./middlewares/error.middleware";
import webhookRoutes from "./routes/webhook.routes";

export const app = express();

app.disable("x-powered-by");

app.get("/healthz", (_req, res) => {
    res.status(200).json({ status: "ok" });
});

app.use("/webhook", webhookRoutes);
app.use(errorMiddleware);
