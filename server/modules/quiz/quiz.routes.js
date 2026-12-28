import { Router } from 'express';
import {
  answerQuizQuestion,
  completeQuizSession,
  createQuizSession,
  deleteQuizSession,
  getQuizSession,
  listQuizSessions,
} from './quiz.service.js';

export function createQuizRouter(db) {
  const router = Router();

  router.post('/chapters/:chapterId/quiz-sessions', async (req, res) => {
    res.status(201).json(await createQuizSession(db, req.params.chapterId, req.body));
  });

  router.get('/chapters/:chapterId/quiz-sessions', (req, res) => {
    res.json(listQuizSessions(db, req.params.chapterId));
  });

  router.get('/quiz-sessions/:id', (req, res) => {
    res.json(getQuizSession(db, req.params.id));
  });

  router.delete('/quiz-sessions/:id', (req, res) => {
    deleteQuizSession(db, req.params.id);
    res.status(204).end();
  });

  router.post('/quiz-sessions/:id/complete', (req, res) => {
    res.json(completeQuizSession(db, req.params.id));
  });

  router.post('/quiz-sessions/:id/questions/:position/answer', async (req, res) => {
    res.json(await answerQuizQuestion(db, req.params.id, req.params.position, req.body));
  });

  return router;
}
