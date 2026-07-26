import { Router, type IRouter } from "express";
import healthRouter from "./health";
import draftRouter from "./draft";
import userDraftsRouter from "./userDrafts";
import feedbackRouter from "./feedback";
import userAdpRouter from "./userAdp";
import seasonWinOddsRouter from "./seasonWinOdds";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/draft", draftRouter);
router.use("/user/drafts", userDraftsRouter);
router.use("/user/adp", userAdpRouter);
router.use("/feedback", feedbackRouter);
router.use("/season-win-odds", seasonWinOddsRouter);

export default router;
