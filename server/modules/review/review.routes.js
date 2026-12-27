import { Router } from 'express';
import { answerReviewItem, getReviewToday } from './review.service.js';

export function createReviewRouter(db) {
  const router = Router();

  router.get('/review/today', (req, res) => {
    res.json(getReviewToday(db));
  });

  router.post('/review/items/:id/answer', async (req, res) => {
    res.json(await answerReviewItem(db, req.params.id, req.body));
  });

  return router;
}
