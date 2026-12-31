import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ZodValidationPipe } from '../src/common/pipes/zod-validation.pipe';

describe('ZodValidationPipe', () => {
  const schema = z.object({
    name: z.string().trim().min(2),
    count: z.coerce.number().int().min(1),
  });
  const pipe = new ZodValidationPipe(schema);

  it('returns parsed data on valid input', () => {
    expect(pipe.transform({ name: '  North Basin  ', count: '3' })).toEqual({
      name: 'North Basin',
      count: 3,
    });
  });

  it('throws BadRequestException with VALIDATION_ERROR on invalid input', () => {
    expect(() => pipe.transform({ name: 'A', count: 0 })).toThrow(BadRequestException);
  });
});
