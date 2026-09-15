import { Router, type IRouter } from "express";
import healthRouter from "./health";
import draftRouter from "./draft";
import userDraftsRouter from "./userDrafts";
import userDraftProfileRouter from "./userDraftProfile";
import feedbackRouter from "./feedback";
import seasonWinOddsRouter from "./seasonWinOdds";
import meRouter from "./me";
import billingRouter from "./billing";
import adminEmailRouter from "./adminEmail";
import adminAnalyticsRouter from "./adminAnalytics";
import playerPropsRouter from "./playerProps";
import adminPlayerPropsRouter from "./adminPlayerProps";
import weeklyOddsRouter from "./weeklyOdds";
import adminWeeklyOddsRouter from "./adminWeeklyOdds";
import adminAccessRouter from "./adminAccess";
import leaguesRouter from "./leagues";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/me", meRouter);
router.use("/billing", billingRouter);
router.use("/draft", draftRouter);
router.use("/user/drafts", userDraftsRouter);
router.use(userDraftProfileRouter);
router.use("/feedback", feedbackRouter);
router.use("/admin/email", adminEmailRouter);
router.use("/admin/analytics", adminAnalyticsRouter);
router.use("/admin/player-props", adminPlayerPropsRouter);
router.use("/admin/weekly-odds", adminWeeklyOddsRouter);
router.use("/admin/access", adminAccessRouter);
router.use("/season-win-odds", seasonWinOddsRouter);
router.use("/player-props", playerPropsRouter);
router.use("/weekly-odds", weeklyOddsRouter);
router.use("/leagues", leaguesRouter);

export default router;
