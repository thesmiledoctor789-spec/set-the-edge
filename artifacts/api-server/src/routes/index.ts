import { Router, type IRouter } from "express";
import healthRouter from "./health";
import draftRouter from "./draft";
import userDraftsRouter from "./userDrafts";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/draft", draftRouter);
router.use("/user/drafts", userDraftsRouter);

export default router;
