import { Router } from 'express';
import * as c from '../controllers/contactController.js';
import { validate } from '../middleware/validate.js';

/* The rep's own contact book. Every query is scoped to the signed-in rep, so
   no one can see or change anyone else's contacts. */
const r = Router();
r.get('/', c.list);
r.post('/', validate(c.contactSchema), c.create);
r.post('/import', validate(c.importSchema), c.importContacts);
r.get('/:id', c.get);
r.patch('/:id', validate(c.contactPatchSchema), c.update);
r.delete('/:id', c.remove);
export default r;
