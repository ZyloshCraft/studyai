import { Router } from 'express';
import {
  addCustomAiProvider,
  getAiSettings,
  removeCustomAiProvider,
  testAiProvider,
  updateAiSettings,
  updateCustomAiProvider,
} from './settings.service.js';

export function createSettingsRouter(db) {
  const router = Router();

  router.get('/ai', (req, res) => {
    res.json(getAiSettings(db));
  });

  router.put('/ai', (req, res) => {
    res.json(updateAiSettings(db, req.body));
  });

  router.post('/ai/test', async (req, res) => {
    res.json(await testAiProvider(db, req.body));
  });

  router.post('/ai/providers', (req, res) => {
    res.status(201).json(addCustomAiProvider(db, req.body));
  });

  router.patch('/ai/providers/:id', (req, res) => {
    res.json(updateCustomAiProvider(db, req.params.id, req.body));
  });

  router.delete('/ai/providers/:id', (req, res) => {
    res.json(removeCustomAiProvider(db, req.params.id));
  });

  return router;
}
