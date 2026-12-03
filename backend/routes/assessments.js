import { Router } from 'express';
import * as c from '../controllers/assessmentController.js';
import { validate } from '../middleware/validate.js';

/* Needs assessments, the rep's side. Every query is scoped to the signed-in rep. */
const r = Router();
r.get('/questions', c.getQuestions);
r.put('/questions', validate(c.questionsBody), c.putQuestions);
r.get('/', c.list);
r.post('/', validate(c.createSchema), c.create);
r.get('/:id', c.get);
r.post('/:id/answers', validate(c.answersSchema), c.answerInPerson);
r.post('/:id/summary', c.resummarize);
r.delete('/:id', c.remove);
export default r;
