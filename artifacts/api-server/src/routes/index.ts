import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import usersRouter from "./users";
import categoriesRouter from "./categories";
import listingsRouter from "./listings";
import savedRouter from "./saved";
import messagesRouter from "./messages";
import reportsRouter from "./reports";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(categoriesRouter);
router.use(listingsRouter);
router.use(savedRouter);
router.use(messagesRouter);
router.use(reportsRouter);

export default router;
