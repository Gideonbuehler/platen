import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { UploadActivity } from '@platen/shared';
import { auth, requireAuth } from '../middleware/auth.js';
import { forgetUpload, listUploads, reportUpload } from '../services/upload-activity.js';

const device = z.object({ deviceId: z.string().min(1).max(100) });

const count = z.number().int().min(0).max(10_000_000);
const report = z.object({
  deviceName: z.string().min(1).max(100),
  kind: z.enum(['web', 'phone', 'desktop']),
  state: z.enum(['uploading', 'waiting', 'done']),
  startedAt: z.string().datetime(),
  total: count,
  done: count,
  failed: count,
  album: z.string().max(200).nullable(),
  current: z.object({ name: z.string().max(300), progress: z.number().min(0).max(1) }).nullable(),
});

/** Uploads under way on any of a person's devices. */
export async function uploadActivityRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/', async (request): Promise<UploadActivity[]> => listUploads(auth(request).userId));

  /** A device saying how far along it is. Answers with the others, which saves it asking. */
  app.put('/:deviceId', async (request): Promise<UploadActivity[]> => {
    const { userId } = auth(request);
    const { deviceId } = device.parse(request.params);
    reportUpload(userId, deviceId, report.parse(request.body));
    return listUploads(userId).filter((other) => other.deviceId !== deviceId);
  });

  app.delete('/:deviceId', async (request, reply) => {
    forgetUpload(auth(request).userId, device.parse(request.params).deviceId);
    return reply.code(204).send();
  });
}
