import { Router, type IRouter } from "express";
import { authMiddleware, optionalAuth, type AuthRequest } from "../middlewares/auth";

// Phase 1 scaffold: stub responses only. See `./shops.ts` for context.

const router: IRouter = Router();

router.get("/shops/:shopId/products", optionalAuth, (_req: AuthRequest, res) => {
  res.json({ products: [], total: 0, page: 1, totalPages: 0 });
});

router.get("/shop-products/:id", optionalAuth, (_req: AuthRequest, res) => {
  res.status(501).json({ error: "Not implemented" });
});

router.post("/shops/:shopId/products", authMiddleware, (_req: AuthRequest, res) => {
  res.status(501).json({ error: "Not implemented" });
});

export default router;
