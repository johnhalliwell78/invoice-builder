import { z } from 'zod';

export const revision = z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine(value => value.length < 19 || value <= '9223372036854775807');
