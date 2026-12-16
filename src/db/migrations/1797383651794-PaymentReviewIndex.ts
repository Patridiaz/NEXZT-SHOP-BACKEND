import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentReviewIndex1797383651794
  implements MigrationInterface {

  name = 'PaymentReviewIndex1797383651794';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "UQ_payment_open_attempt"
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_payment_open_attempt"
      ON "payment_transaction" ("orderId")
      WHERE "attemptState" IN (
        'CREATING',
        'ACTIVE',
        'UNKNOWN'
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "UQ_payment_open_attempt"
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_payment_open_attempt"
      ON "payment_transaction" ("orderId")
      WHERE "attemptState" IN (
        'CREATING',
        'ACTIVE',
        'UNKNOWN',
        'REVIEW'
      )
    `);
  }
}
