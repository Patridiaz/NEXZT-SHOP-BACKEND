import { MigrationInterface, QueryRunner } from 'typeorm';

export class SaleReturns1797383651797
  implements MigrationInterface {

  name = 'SaleReturns1797383651797';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE sale_returns (
        id SERIAL PRIMARY KEY,
        request_id UUID NOT NULL UNIQUE,
        request_hash VARCHAR(64) NOT NULL,
        order_id INTEGER NOT NULL
          REFERENCES "order"(id) ON DELETE RESTRICT,
        amount NUMERIC(10,0) NOT NULL CHECK (amount > 0),
        reason VARCHAR(1000) NOT NULL,
        refund_method VARCHAR(30) NOT NULL,
        refund_reference VARCHAR(150),
        admin_id INTEGER NOT NULL
          REFERENCES "user"(id) ON DELETE RESTRICT,
        admin_email VARCHAR(254) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

        CONSTRAINT chk_return_hash
          CHECK (request_hash ~ '^[0-9a-f]{64}$'),

        CONSTRAINT chk_return_reason
          CHECK (LENGTH(TRIM(reason)) > 0),

        CONSTRAINT chk_return_method
          CHECK (
            refund_method IN (
              'EFECTIVO',
              'DEBITO',
              'CREDITO',
              'TRANSFERENCIA'
            )
          )
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_sale_returns_order
      ON sale_returns (order_id)
    `);

    await queryRunner.query(`
      CREATE TABLE sale_return_items (
        id SERIAL PRIMARY KEY,

        return_id INTEGER NOT NULL
          REFERENCES sale_returns(id) ON DELETE RESTRICT,

        order_item_id INTEGER NOT NULL
          REFERENCES order_item(id) ON DELETE RESTRICT,

        quantity INTEGER NOT NULL
          CHECK (quantity > 0),

        restock_quantity INTEGER NOT NULL
          CHECK (
            restock_quantity >= 0
            AND restock_quantity <= quantity
          ),

        unit_price NUMERIC(10,2) NOT NULL
          CHECK (unit_price > 0),

        unit_cost NUMERIC(10,2) NOT NULL
          CHECK (unit_cost >= 0),

        sale_kardex_id INTEGER NOT NULL
          REFERENCES kardex(id) ON DELETE RESTRICT,

        return_kardex_id INTEGER UNIQUE
          REFERENCES kardex(id) ON DELETE RESTRICT,

        CONSTRAINT uq_return_order_item
          UNIQUE (return_id, order_item_id),

        CONSTRAINT chk_return_kardex
          CHECK (
            (
              restock_quantity = 0
              AND return_kardex_id IS NULL
            )
            OR
            (
              restock_quantity > 0
              AND return_kardex_id IS NOT NULL
            )
          )
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_sale_return_items_order_item
      ON sale_return_items (order_item_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE sale_return_items');
    await queryRunner.query('DROP TABLE sale_returns');
  }
}
