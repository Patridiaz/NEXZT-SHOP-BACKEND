import { MigrationInterface, QueryRunner } from 'typeorm';

export class SecureFlowPayments1797383651793
  implements MigrationInterface {

  name = 'SecureFlowPayments1797383651793';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [result] = await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM "payment_transaction"`,
    );

    if (Number(result.count) !== 0) {
      throw new Error(
        'Existen pagos anteriores. Se requiere revisar su migracion.',
      );
    }

    await queryRunner.query(`
      ALTER TABLE "order"
      ADD COLUMN "guestAccessTokenHash" varchar(64),
      ADD COLUMN "guestAccessExpiresAt" timestamptz
    `);

    await queryRunner.query(`
      ALTER TABLE "payment_transaction"
      ALTER COLUMN "token" DROP NOT NULL,
      ALTER COLUMN "orderId" SET NOT NULL,
      ADD COLUMN "commerceOrder" varchar,
      ADD COLUMN "flowOrder" varchar,
      ADD COLUMN "currency" varchar(3) NOT NULL DEFAULT 'CLP',
      ADD COLUMN "providerStatus" integer,
      ADD COLUMN "paymentUrl" varchar,
      ADD COLUMN "confirmedAt" timestamptz,
      ADD COLUMN "processedAt" timestamptz,
      ADD COLUMN "requiresReview" boolean NOT NULL DEFAULT false,
      ADD COLUMN "reviewReason" text,
      ADD COLUMN "attemptState" varchar(20) NOT NULL DEFAULT 'CREATING'
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_payment_commerce_order"
      ON "payment_transaction" ("commerceOrder")
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_payment_flow_order"
      ON "payment_transaction" ("flowOrder")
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

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [result] = await queryRunner.query(
      `SELECT COUNT(*)::int AS count FROM "payment_transaction"`,
    );

    if (Number(result.count) !== 0) {
      throw new Error(
        'No se permite revertir esta migracion con pagos registrados.',
      );
    }

    await queryRunner.query(`
      DROP INDEX "UQ_payment_open_attempt"
    `);

    await queryRunner.query(`
      DROP INDEX "UQ_payment_flow_order"
    `);

    await queryRunner.query(`
      DROP INDEX "UQ_payment_commerce_order"
    `);

    await queryRunner.query(`
      ALTER TABLE "payment_transaction"
      DROP COLUMN "attemptState",
      DROP COLUMN "reviewReason",
      DROP COLUMN "requiresReview",
      DROP COLUMN "processedAt",
      DROP COLUMN "confirmedAt",
      DROP COLUMN "paymentUrl",
      DROP COLUMN "providerStatus",
      DROP COLUMN "currency",
      DROP COLUMN "flowOrder",
      DROP COLUMN "commerceOrder",
      ALTER COLUMN "token" SET NOT NULL,
      ALTER COLUMN "orderId" DROP NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "order"
      DROP COLUMN "guestAccessExpiresAt",
      DROP COLUMN "guestAccessTokenHash"
    `);
  }
}
