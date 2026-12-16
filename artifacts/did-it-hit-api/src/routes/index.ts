import { Router, type IRouter } from "express";
import healthRouter from "./health";
import publicRouter from "./public";
import adminRouter from "./admin";
import socialCardsRouter from "./social-cards";
import { sessionRouter } from "../lib/auth";
import { suiteSessionRouter } from "../lib/suite-auth";
import creatorAuthRouter from "./creator-auth";
import creatorRouter from "./creator";

const router: IRouter = Router();

router.use(healthRouter);
router.use(creatorAuthRouter);
router.use(creatorRouter);
router.use(publicRouter);
router.use("/admin", sessionRouter);
router.use(suiteSessionRouter);
router.use("/admin/social-cards", socialCardsRouter);
router.use("/admin", adminRouter);

export default router;
