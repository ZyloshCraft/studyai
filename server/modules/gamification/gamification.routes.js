import { Router } from 'express';
import { getGamificationSummary } from './gamification.service.js';

export function createGamificationRouter(db) {
  const router = Router();

  router.get('/gamification/summary', (req, res) => {
    res.json(getGamificationSummary(db));
  });

  return router;
}
