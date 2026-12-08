/**
 * Minimal AWS Lambda SQS event record shape.
 */
export interface SqsRecord {
  readonly messageId: string;
  readonly body: string;
}

/**
 * Minimal AWS Lambda SQS trigger event shape.
 */
export interface SqsEvent {
  readonly Records: SqsRecord[];
}
