import { Router, type IRouter } from "express";
import healthRouter from "./health";
import draftRouter from "./draft";
import userDraftsRouter from "./userDrafts";
import feedbackRouter from "./feedback";
import seasonWinOddsRouter from "./seasonWinOdds";
import yahooRouter from "./yahoo";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/draft", draftRouter);
router.use("/user/drafts", userDraftsRouter);
router.use("/feedback", feedbackRouter);
router.use("/season-win-odds", seasonWinOddsRouter);
router.use("/yahoo", yahooRouter);

export default router;
