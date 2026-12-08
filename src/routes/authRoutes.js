import express from "express";

import { register, login, challenge, registerPushToken } from "../controllers/authController.js";
import { validateBnsName, removeBnsName } from "../controllers/bnsController.js";
import { getTokenNotificationPreferences, setTokenNotificationPreference } from "../controllers/tokenNotificationController.js";
import { authenticate, bindRawIdToToken } from "../middleware/authMiddleware.js";
import { authLimiter } from "../middleware/rateLimiters.js";

const router = express.Router();

// Account endpoints: Bearer token (enforced when AUTH_REQUIRED=true), and the
// token must belong to the rawId being acted on.
const protect = [authenticate, bindRawIdToToken];

router.post("/register", authLimiter, register);

router.post("/challenge", authLimiter, challenge);

router.post("/login", authLimiter, login);

router.post("/register-push-token", authLimiter, protect, registerPushToken);

router.post("/validate-bns-name", authLimiter, protect, validateBnsName);

router.post("/remove-bns-name", authLimiter, protect, removeBnsName);

// Per-token notification bell (Token Details screen).
router.post("/token-notifications", authLimiter, protect, getTokenNotificationPreferences);

router.post("/token-notification", authLimiter, protect, setTokenNotificationPreference);

export default router;
