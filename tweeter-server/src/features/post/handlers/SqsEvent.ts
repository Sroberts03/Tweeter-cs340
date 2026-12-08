import { Status, StatusDto } from "tweeter-shared";
import { DynamoDaoFactory } from "../../../dal/dao/DynamoDaoFactory";
import { StatusFanoutService } from "../StatusFanoutService";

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

/**
 * Shared SQS handler helper that parses each record's JSON body,
 * validates/hydrates the Status domain object, and invokes the handler callback.
 */
export async function processSqsStatusRecords<T extends { status: StatusDto }>(
  event: SqsEvent,
  onRecord: (
    fanoutService: StatusFanoutService,
    payload: T,
    status: Status
  ) => Promise<void>
): Promise<void> {
  const fanoutService = new StatusFanoutService(new DynamoDaoFactory());

  for (const record of event.Records ?? []) {
    const payload = JSON.parse(record.body) as T;
    const status = Status.fromDto(payload?.status);
    if (!status) {
      throw new Error(
        `[Bad Request] Invalid status payload in SQS message ${record.messageId}`
      );
    }

    await onRecord(fanoutService, payload, status);
  }
}
