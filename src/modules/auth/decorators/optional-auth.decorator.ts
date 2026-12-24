import { applyDecorators, SetMetadata } from '@nestjs/common';
import { Public } from './public.decorator.js';

export const IS_OPTIONAL_AUTH_KEY = 'isOptionalAuth';

export const OptionalAuth = () =>
  applyDecorators(Public(), SetMetadata(IS_OPTIONAL_AUTH_KEY, true));
