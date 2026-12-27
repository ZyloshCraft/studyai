import { Router } from 'express';
import { searchResources } from './search.service.js';

export function createSearchRouter(db) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(searchResources(db, { query: req.query.q, limit: req.query.limit }));
  });

  return router;
}
