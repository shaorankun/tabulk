export class CreateOperationDto {
  userId!: string;
  kind!: 'tab-delete' | 'split' | 'undo';
  payload!: Record<string, any>;
}