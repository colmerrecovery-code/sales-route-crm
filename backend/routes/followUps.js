import { Router } from 'express';
import * as c from '../controllers/followUpController.js';
import { validate } from '../middleware/validate.js';

/* Follow-up reminders and AI-written follow-up emails. Every query is scoped
   to the signed-in rep. */
const r = Router();
r.get('/', c.list);
r.post('/', validate(c.createSchema), c.create);
r.get('/ai', c.aiStatus);
r.post('/draft-email', validate(c.draftSchema), c.draft);
r.patch('/:id', validate(c.updateSchema), c.update);
r.delete('/:id', c.remove);
export default r;
