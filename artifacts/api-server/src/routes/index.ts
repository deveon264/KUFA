import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import usersRouter from "./users";
import categoriesRouter from "./categories";
import listingsRouter from "./listings";
import savedRouter from "./saved";
import messagesRouter from "./messages";
import reportsRouter from "./reports";
import reviewsRouter from "./reviews";
import notificationsRouter from "./notifications";
import notificationPreferencesRouter from "./notification-preferences";
import notificationPermissionEventsRouter from "./notification-permission-events";
import pushTokensRouter from "./push-tokens";
import storageRouter from "./storage";
import shopsRouter from "./shops";
import shopProductsRouter from "./shop-products";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(categoriesRouter);
router.use(listingsRouter);
router.use(savedRouter);
router.use(messagesRouter);
router.use(reportsRouter);
router.use(reviewsRouter);
router.use(notificationsRouter);
router.use(notificationPreferencesRouter);
router.use(notificationPermissionEventsRouter);
router.use(pushTokensRouter);
router.use(storageRouter);
router.use(shopsRouter);
router.use(shopProductsRouter);

export default router;
