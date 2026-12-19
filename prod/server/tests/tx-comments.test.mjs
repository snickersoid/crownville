import test from 'node:test';
import assert from 'node:assert/strict';
import { packCodeOf, hydraCrownComment, hydraInvoiceOf } from '../tx-comments.js';

test('набор: новый и старый формат', () => {
  assert.equal(packCodeOf('Crownville: starter pack · pack_starter_440961021'), 'pack_starter_440961021');
  assert.equal(packCodeOf('pack_starter_440961021'), 'pack_starter_440961021');
  assert.equal(packCodeOf('Crownville deposit #<ADMIN_TG_ID>'), '');
  assert.equal(packCodeOf('my pack_starter_1'), '');
  assert.equal(packCodeOf(''), '');
});

test('Hydra за CROWN: новый и старый формат', () => {
  assert.equal(hydraInvoiceOf(hydraCrownComment('HCV-0a1b2c3d')), 'HCV-0a1b2c3d');
  assert.equal(hydraInvoiceOf('HCV-0a1b2c3d'), 'HCV-0a1b2c3d');
  assert.equal(hydraInvoiceOf('Crownville: building upgrade · order qabc'), '');
});
