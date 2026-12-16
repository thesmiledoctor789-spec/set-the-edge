import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { authMiddleware } from "./middlewares/authMiddleware";
import { suiteAuthMiddleware } from "./lib/suite-auth";
import { logger } from "./lib/logger";
import { InputError } from "./lib/season";
import type { Request, Response, NextFunction } from "express";

const app: Express = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: true }));
app.use(suiteAuthMiddleware());
app.use(authMiddleware);

app.use("/api/dih", router);
app.use("/api/dih", (_req,res)=>res.status(404).json({error:"API endpoint not found."}));
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof InputError) { res.status(err.status).json({error:err.message}); return; }
  if (err && typeof err==="object" && "issues" in err) {
    const issues=(err as {issues:{path:(string|number)[];message:string}[]}).issues;
    res.status(400).json({error:issues.map(i=>`${i.path.join(".")||"Input"}: ${i.message}`).join("; ")}); return;
  }
  if (err && typeof err==="object" && "code" in err && err.code==="23505") {
    res.status(409).json({error:"That creator slug already exists. Choose another."}); return;
  }
  req.log.error({err},"Request failed");
  res.status(500).json({error:"The request could not be saved. Please try again; no partial changes were committed."});
});

export default app;
