import { Router } from 'express';
import {
  convertMessageToQuestion,
  getChatThread,
  listChatThreads,
  sendChatMessage,
  updateChatThread,
} from './chat.service.js';

export function createChatRouter(db) {
  const router = Router();

  router.get('/chapters/:chapterId/chat-threads', (req, res) => {
    res.json(listChatThreads(db, req.params.chapterId, req.query.resourceId));
  });

  router.post('/chapters/:chapterId/chat', async (req, res) => {
    const result = await sendChatMessage(db, req.params.chapterId, req.body);
    res.status(result.created ? 201 : 200).json(result);
  });

  router.get('/chat-threads/:id', (req, res) => {
    res.json(getChatThread(db, req.params.id));
  });

  router.patch('/chat-threads/:id', (req, res) => {
    res.json(updateChatThread(db, req.params.id, req.body));
  });

  router.post('/chat-messages/:id/to-question', async (req, res) => {
    res.status(201).json(await convertMessageToQuestion(db, req.params.id, req.body));
  });

  return router;
}
