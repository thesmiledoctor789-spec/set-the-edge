import { Router, type IRouter } from "express";
import healthRouter from "./health";
import draftRouter from "./draft";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/draft", draftRouter);

export default router;
