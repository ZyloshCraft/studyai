import { Router } from 'express';
import {
  emptyTrash,
  listTrash,
  purgeExpiredTrash,
  purgeTrashItem,
  restoreTrashItem,
} from './trash.service.js';

export function createTrashRouter(db, uploadsDir) {
  const router = Router();

  router.get('/', (req, res) => {
    purgeExpiredTrash(db, uploadsDir);
    res.json({ retentionDays: 30, items: listTrash(db) });
  });

  router.post('/:type/:id/restore', (req, res) => {
    res.json(restoreTrashItem(db, req.params.type, req.params.id));
  });

  router.delete('/:type/:id', (req, res) => {
    purgeTrashItem(db, uploadsDir, req.params.type, req.params.id);
    res.status(204).end();
  });

  router.delete('/', (req, res) => {
    const purged = emptyTrash(db, uploadsDir);
    res.json({ purged });
  });

  return router;
}
