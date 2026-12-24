import { Router } from 'express';
import {
  createSubject,
  deleteSubject,
  getSubject,
  listSubjects,
  reorderSubjects,
  updateSubject,
} from './subjects.service.js';

export function createSubjectsRouter(db, uploadsDir) {
  const router = Router();

  router.get('/', (req, res) => {
    res.json(listSubjects(db));
  });

  router.post('/', (req, res) => {
    res.status(201).json(createSubject(db, req.body));
  });

  router.put('/reorder', (req, res) => {
    res.json(reorderSubjects(db, req.body));
  });

  router.get('/:id', (req, res) => {
    res.json(getSubject(db, req.params.id));
  });

  router.patch('/:id', (req, res) => {
    res.json(updateSubject(db, req.params.id, req.body));
  });

  router.delete('/:id', (req, res) => {
    deleteSubject(db, uploadsDir, req.params.id);
    res.status(204).end();
  });

  return router;
}
