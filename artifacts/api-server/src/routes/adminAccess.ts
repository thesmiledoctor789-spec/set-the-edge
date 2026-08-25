import { Router } from "express";
import { requireAdmin, requireAuth } from "../lib/adminAuth";

const router = Router();

router.get("/", requireAuth, requireAdmin, (_req, res) => {
  res.json({ isAdmin: true });
});

export default router;