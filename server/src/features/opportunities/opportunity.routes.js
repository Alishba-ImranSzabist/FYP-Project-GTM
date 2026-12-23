import { Router } from "express";
import { protect, authorize } from "../../middleware/authMiddleware.js";
import { validate } from "../../middleware/validate.js";
import { USER_ROLES } from "../users/user.model.js";
import * as controller from "./opportunity.controller.js";
import {
  createScanSchema,
  contactLookupSchema,
  latestRunQuerySchema,
  historyQuerySchema,
  resultParamsSchema,
  runParamsSchema,
  saveResultSchema,
  saveSelectedResultsSchema,
  scraperSettingsSchema,
} from "./opportunity.validation.js";

const router = Router();

router.use(protect, authorize(USER_ROLES.SERVICE_PROVIDER));

router.get("/config", controller.config);
router.put("/config", validate(scraperSettingsSchema), controller.saveConfig);
router.post("/runs", validate(createScanSchema), controller.start);
router.get("/runs/latest", validate(latestRunQuerySchema, "query"), controller.latest);
router.get("/saved", validate(historyQuerySchema, 'query'), controller.savedHistory);
router.get("/saved/:runId", validate(runParamsSchema, "params"), controller.savedRun);
router.delete("/saved/:runId", validate(runParamsSchema, "params"), controller.removeSavedRun);
router.get("/runs/:runId", validate(runParamsSchema, "params"), controller.get);
router.post("/runs/:runId/cancel", validate(runParamsSchema, "params"), controller.cancel);
router.patch(
  "/runs/:runId/results",
  validate(runParamsSchema, "params"),
  validate(saveSelectedResultsSchema),
  controller.saveSelectedResults,
);
router.patch(
  "/runs/:runId/results/:resultId",
  validate(resultParamsSchema, "params"),
  validate(saveResultSchema),
  controller.saveResult,
);
router.post(
  "/runs/:runId/results/:resultId/contact",
  validate(resultParamsSchema, "params"),
  validate(contactLookupSchema),
  controller.findContact,
);

export default router;
