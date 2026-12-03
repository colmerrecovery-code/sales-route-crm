import { Router } from 'express';
import * as c from '../controllers/authController.js';
import { validate } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';

const r = Router();
r.post('/register', validate(c.registerSchema), c.register);
r.post('/login', validate(c.loginSchema), c.login);
r.post('/forgot', validate(c.forgotSchema), c.forgotPassword);
r.post('/reset', validate(c.resetSchema), c.resetPassword);
r.get('/me', requireAuth, c.me);
r.put('/me/password', requireAuth, validate(c.passwordSchema), c.changePassword);
r.post('/refresh', requireAuth, c.refresh);
r.post('/signout-all', requireAuth, c.signOutEverywhere);
r.get('/config', requireAuth, c.config);
r.put('/me/cadence', requireAuth, validate(c.cadenceSchema), c.setCadence);
r.put('/me/home', requireAuth, c.setHome);
export default r;
