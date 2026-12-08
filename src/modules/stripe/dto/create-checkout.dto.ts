import { IsIn, IsString } from 'class-validator';
import type { PlanId } from '../../../common/constants/plans.constant.js';

export class CreateCheckoutDto {
  @IsString()
  @IsIn(['basic', 'pro', 'bundle'])
  planId!: PlanId;
}
