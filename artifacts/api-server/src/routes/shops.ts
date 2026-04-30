import { Router, type IRouter } from "express";
import { authMiddleware, optionalAuth, type AuthRequest } from "../middlewares/auth";

// Phase 1 scaffold: these endpoints intentionally do nothing real yet. They
// exist so OpenAPI codegen produces typed React Query hooks the mobile app
// will consume in Phase 2+. Auth middleware is wired now so later phases
// don't have to refactor route registrations.

const router: IRouter = Router();

router.get("/shops/me", authMiddleware, (_req: AuthRequest, res) => {
  res.status(501).json({ error: "Not implemented" });
});

router.get("/shops", optionalAuth, (_req: AuthRequest, res) => {
  res.json({ shops: [], total: 0, page: 1, totalPages: 0 });
});

router.get("/shops/:id", optionalAuth, (_req: AuthRequest, res) => {
  res.status(501).json({ error: "Not implemented" });
});

export default router;
