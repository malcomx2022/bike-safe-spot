import { Router, type NextFunction, type Request, type Response } from 'express';
import { env } from '../env.js';
import { asyncHandler } from '../http.js';
import { sameToken } from '../metrics.js';
import { recordAudit } from '../audit.js';
import { logger } from '../logger.js';
import {
  JOB_BUSY_MESSAGE,
  releaseJob,
  runPayoutCycle,
  runPendingExpiryCycle,
  runReminderCycle,
  runRetentionCycle,
  tryAcquireJob,
} from '../scheduler.js';

/**
 * Lot V — voie « cron externe » des tâches de fond. Un cron n'a pas de jeton d'admin humain
 * (15 min de vie, 2FA) : il présente `CRON_TOKEN` en `Authorization: Bearer`. Sans jeton
 * configuré, la voie est fermée (404). Chaque tâche fait exactement le passage du planificateur
 * (`scheduler.ts`) — les versements reprennent aussi les lots restés en cours (lot Q).
 * Un passage déjà en cours sur l'instance ⇒ 409 (pas d'empilement), qu'il vienne du cron, du
 * planificateur ou d'un admin (verrou commun, lot AA).
 */
const router = Router();

function requireCronToken(req: Request, res: Response, next: NextFunction): void {
  if (!env.cronToken) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  const auth = req.headers.authorization;
  const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
  if (!sameToken(token, env.cronToken)) {
    res.status(401).json({ error: 'Non autorisé' });
    return;
  }
  next();
}

type Cycle = () => Promise<{ result: object; failed: string[] }>;

const JOBS: Record<string, Cycle> = {
  payouts: async () => ({ result: await runPayoutCycle(), failed: [] }),
  reminders: runReminderCycle,
  'expire-pending': runPendingExpiryCycle,
  retention: async () => ({ result: await runRetentionCycle(), failed: [] }),
};

export const CRON_JOBS = Object.keys(JOBS);

router.post(
  '/:job',
  requireCronToken,
  asyncHandler(async (req, res) => {
    const name = req.params.job;
    const cycle = Object.hasOwn(JOBS, name) ? JOBS[name] : undefined;
    if (!cycle) {
      res.status(404).json({ error: 'Tâche inconnue' });
      return;
    }
    // Lot AA : même verrou que le planificateur et les passages manuels des admins.
    if (!tryAcquireJob(name)) {
      res.status(409).json({ error: JOB_BUSY_MESSAGE });
      return;
    }
    try {
      const { result, failed } = await cycle();
      // Les versements et la purge écrivent de l'argent ou suppriment des données : tracés.
      if (name === 'payouts' || name === 'retention') {
        await recordAudit({
          actorId: null,
          action: name === 'payouts' ? 'payout.run' : 'retention.run',
          targetType: name === 'payouts' ? 'payout' : 'platform',
          targetId: null,
          metadata: { source: 'cron', ...result },
          ip: req.ip,
        });
      }
      logger.info('jobs.cron_run', { job: name, failed });
      if (failed.length > 0) {
        res.status(500).json({ error: `Passage incomplet : ${failed.join(', ')}`, ...result });
        return;
      }
      res.json(result);
    } finally {
      releaseJob(name);
    }
  }),
);

export default router;
