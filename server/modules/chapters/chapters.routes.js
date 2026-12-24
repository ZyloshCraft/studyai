import { Router } from 'express';
import {
  createChapter,
  deleteChapter,
  getChapter,
  listChapters,
  reorderChapters,
  updateChapter,
} from './chapters.service.js';

export function createChaptersRouter(db, uploadsDir) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(listChapters(db, req.query.subjectId));
  });

  router.post('/', (req, res) => {
    res.status(201).json(createChapter(db, req.body));
  });

  router.put('/reorder', (req, res) => {
    res.json(reorderChapters(db, req.body));
  });

  router.get('/:id', (req, res) => {
    res.json(getChapter(db, req.params.id));
  });

  router.patch('/:id', (req, res) => {
    res.json(updateChapter(db, req.params.id, req.body));
  });

  router.delete('/:id', (req, res) => {
    deleteChapter(db, uploadsDir, req.params.id);
    res.status(204).end();
  });

  return router;
}
