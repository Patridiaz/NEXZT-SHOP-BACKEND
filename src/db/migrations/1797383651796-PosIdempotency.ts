import { MigrationInterface, QueryRunner } from 'typeorm';

export class PosIdempotency1797383651796
  implements MigrationInterface {

  name = 'PosIdempotency1797383651796';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "order"
      ADD COLUMN "posRequestId" uuid,
      ADD COLUMN "posRequestHash" varchar(64)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_order_pos_request_id"
      ON "order" ("posRequestId")
      WHERE "posRequestId" IS NOT NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "order"
      ADD CONSTRAINT "CHK_order_pos_request"
      CHECK (
        (
          "posRequestId" IS NULL
          AND "posRequestHash" IS NULL
        )
        OR
        (
          "channel" = 'POS'
          AND "posRequestId" IS NOT NULL
          AND "posRequestHash" IS NOT NULL
          AND "posRequestHash" ~ '^[0-9a-f]{64}$'
        )
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "order"
      DROP CONSTRAINT "CHK_order_pos_request"
    `);

    await queryRunner.query(`
      DROP INDEX "UQ_order_pos_request_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "order"
      DROP COLUMN "posRequestHash",
      DROP COLUMN "posRequestId"
    `);
  }
}
