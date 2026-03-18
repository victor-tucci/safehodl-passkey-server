import express from "express";

import { register, login } from "../controllers/authController.js";
import { validateBnsName } from "../controllers/bnsController.js";

const router = express.Router();

router.post("/register", register);

router.post("/login", login);

router.post("/validate-bns-name", validateBnsName);

export default router;
