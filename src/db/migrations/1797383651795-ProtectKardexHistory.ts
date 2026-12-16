import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProtectKardexHistory1797383651795
  implements MigrationInterface {

  name = 'ProtectKardexHistory1797383651795';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kardex"
      DROP CONSTRAINT "FK_87a898ca5c51fe649c6f46a25b3"
    `);

    await queryRunner.query(`
      ALTER TABLE "kardex"
      ADD CONSTRAINT "FK_87a898ca5c51fe649c6f46a25b3"
      FOREIGN KEY ("product_id")
      REFERENCES "products"("id")
      ON DELETE RESTRICT
      ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "kardex"
      DROP CONSTRAINT "FK_87a898ca5c51fe649c6f46a25b3"
    `);

    await queryRunner.query(`
      ALTER TABLE "kardex"
      ADD CONSTRAINT "FK_87a898ca5c51fe649c6f46a25b3"
      FOREIGN KEY ("product_id")
      REFERENCES "products"("id")
      ON DELETE CASCADE
      ON UPDATE NO ACTION
    `);
  }
}
