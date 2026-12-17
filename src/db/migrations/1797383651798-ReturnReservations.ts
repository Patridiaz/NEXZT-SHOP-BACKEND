import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnReservations1797383651798
  implements MigrationInterface {

  name = 'ReturnReservations1797383651798';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE sale_return_requests (
        id UUID PRIMARY KEY,

        request_hash VARCHAR(64) NOT NULL
          CHECK (request_hash ~ '^[0-9a-f]{64}$'),

        order_id INTEGER NOT NULL
          REFERENCES "order"(id) ON DELETE RESTRICT,

        admin_id INTEGER NOT NULL
          REFERENCES "user"(id) ON DELETE RESTRICT,

        admin_email VARCHAR(254) NOT NULL,

        amount NUMERIC(10,0) NOT NULL
          CHECK (amount > 0),

        reason VARCHAR(1000) NOT NULL
          CHECK (LENGTH(TRIM(reason)) > 0),

        refund_method VARCHAR(30) NOT NULL
          CHECK (
            refund_method IN (
              'EFECTIVO',
              'DEBITO',
              'CREDITO',
              'TRANSFERENCIA'
            )
          ),

        refund_reference VARCHAR(150),

        status VARCHAR(30) NOT NULL
          DEFAULT 'PREPARED'
          CHECK (
            status IN (
              'PREPARED',
              'REFUND_IN_PROGRESS',
              'REVIEW',
              'COMPLETED',
              'CANCELLED',
              'EXPIRED'
            )
          ),

        completed_return_id INTEGER UNIQUE
          REFERENCES sale_returns(id) ON DELETE RESTRICT,

        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        expires_at TIMESTAMPTZ NOT NULL,
        refund_started_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,

        CONSTRAINT chk_return_request_expiration
          CHECK (expires_at > created_at),

        CONSTRAINT chk_return_request_completed
          CHECK (
            (
              status = 'COMPLETED'
              AND completed_return_id IS NOT NULL
              AND completed_at IS NOT NULL
            )
            OR
            (
              status <> 'COMPLETED'
              AND completed_return_id IS NULL
              AND completed_at IS NULL
            )
          ),

        CONSTRAINT chk_return_request_started
          CHECK (
            status NOT IN (
              'REFUND_IN_PROGRESS',
              'REVIEW',
              'COMPLETED'
            )
            OR refund_started_at IS NOT NULL
          )
      )
    `);

    await queryRunner.query(`
      CREATE TABLE sale_return_request_items (
        id SERIAL PRIMARY KEY,

        request_id UUID NOT NULL
          REFERENCES sale_return_requests(id)
          ON DELETE RESTRICT,

        order_item_id INTEGER NOT NULL
          REFERENCES order_item(id)
          ON DELETE RESTRICT,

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

        UNIQUE (request_id, order_item_id)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_return_requests_active_order
      ON sale_return_requests (order_id)
      WHERE status IN (
        'PREPARED',
        'REFUND_IN_PROGRESS',
        'REVIEW'
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_return_requests_expiration
      ON sale_return_requests (expires_at)
      WHERE status = 'PREPARED'
    `);

    await queryRunner.query(`
      CREATE INDEX idx_return_request_items_order_item
      ON sale_return_request_items (order_item_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [result] = await queryRunner.query(
      'SELECT COUNT(*)::int AS total FROM sale_return_requests'
    );

    if (result.total > 0) {
      throw new Error(
        'No se puede eliminar el historial de solicitudes'
      );
    }

    await queryRunner.query(
      'DROP TABLE sale_return_request_items'
    );

    await queryRunner.query(
      'DROP TABLE sale_return_requests'
    );
  }
}
