import express from "express";

import { register, login, registerPushToken, testNotification, sendTransactionNotification } from "../controllers/authController.js";
import { validateBnsName, removeBnsName } from "../controllers/bnsController.js";

const router = express.Router();

router.post("/register", register);

router.post("/login", login);

router.post("/register-push-token", registerPushToken);

router.post("/validate-bns-name", validateBnsName);

router.post("/remove-bns-name", removeBnsName);

router.post("/test-notification", testNotification);

router.post("/send-transaction-notification",sendTransactionNotification);

export default router;
