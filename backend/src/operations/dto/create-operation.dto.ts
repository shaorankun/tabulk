export class CreateOperationDto {
  userId!: string;
  kind!: 'tab-delete' | 'split' | 'group-delete' | 'session-delete' | 'undo';
  payload!: Record<string, any>;
}