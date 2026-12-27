import test from 'node:test';
import assert from 'node:assert/strict';

// Sonde temporaire : doit échouer pour valider l'auto-update (retirée aussitôt après).
test('sonde echec volontaire', () => {
  assert.equal(1, 2);
});

