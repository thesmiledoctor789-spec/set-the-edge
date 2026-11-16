import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import router from "./routes";
import { logger, serializeRequestForLog } from "./lib/logger";
import {
  CLERK_PROXY_PATH,
  clerkProxyMiddleware,
  getClerkProxyHost,
} from "./middlewares/clerkProxyMiddleware";
import { WebhookHandlers } from "./webhookHandlers";
import { corsOptions } from "./middlewares/corsPolicy";
import {
  billingWriteLimiter,
  generalApiLimiter,
  providerWriteLimiter,
} from "./middlewares/rateLimit";

const app: Express = express();

// Behind Replit's reverse proxy, so the client IP is the last hop recorded in
// X-Forwarded-For. Trusting one proxy hop makes req.ip resolve to that hop
// instead of a fully client-spoofable XFF value.
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req: serializeRequestForLog,
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());

// Stripe webhook — MUST be registered before express.json() (needs raw Buffer)
app.post(
  "/api/stripe/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const signature = req.headers["stripe-signature"];
    if (!signature) {
      return res.status(400).json({ error: "Missing stripe-signature" });
    }
    try {
      const sig = Array.isArray(signature) ? signature[0] : signature;
      if (!Buffer.isBuffer(req.body)) {
        logger.error(
          "STRIPE WEBHOOK ERROR: req.body is not a Buffer — webhook route must be registered before express.json()",
        );
        return res.status(500).json({ error: "Webhook processing error" });
      }
      await WebhookHandlers.processWebhook(req.body as Buffer, sig);
      return res.status(200).json({ received: true });
    } catch (error: any) {
      logger.error({ err: error }, "Stripe webhook error");
      return res.status(400).json({ error: "Webhook processing error" });
    }
  },
);

app.use(cors(corsOptions()));
// SavedLeague snapshots contain draft state and are intentionally accepted
// only on the league foundation surface. Keep the global parser conservative.
app.use("/api/leagues", express.json({ limit: "5mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);

app.use("/api", generalApiLimiter);
app.use("/api/leagues", providerWriteLimiter);
app.use("/api/billing", billingWriteLimiter);
app.use("/api", router);

export default app;
