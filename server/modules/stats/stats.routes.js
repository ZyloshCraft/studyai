import { Router } from 'express';
import { getStats } from './stats.service.js';

export function createStatsRouter(db) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(getStats(db));
  });

  return router;
}
