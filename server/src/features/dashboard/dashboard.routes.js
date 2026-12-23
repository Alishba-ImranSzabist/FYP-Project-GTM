import { Router } from 'express';
import { protect, authorize } from '../../middleware/authMiddleware.js';
import { asyncHandler, sendSuccess } from '../../utils/response.js';
import { ApiError } from '../../utils/ApiError.js';
import { getDashboard } from './dashboard.service.js';
const router = Router();
router.get('/', protect, authorize('business','service_provider','admin'), asyncHandler(async (req,res) => {
  const days = req.query.days ?? '30';
  if (Object.keys(req.query).some(key => key !== 'days') || !['7','30','90'].includes(days)) {
    throw ApiError.badRequest('Choose 7, 30 or 90 days.');
  }
  res.set('Cache-Control','no-store');
  return sendSuccess(res, await getDashboard(req.user, Number(days)));
}));
export default router;
