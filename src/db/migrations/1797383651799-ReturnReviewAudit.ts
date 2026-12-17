import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReturnReviewAudit1797383651799
  implements MigrationInterface {

  name = 'ReturnReviewAudit1797383651799';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE sale_return_review_events (
        id SERIAL PRIMARY KEY,

        request_id UUID NOT NULL
          REFERENCES sale_return_requests(id)
          ON DELETE RESTRICT,

        admin_id INTEGER NOT NULL
          REFERENCES "user"(id)
          ON DELETE RESTRICT,

        admin_email VARCHAR(254) NOT NULL,

        action VARCHAR(30) NOT NULL
          CHECK (
            action IN (
              'MARK_REVIEW',
              'CONFIRM_REFUND',
              'CONFIRM_NO_REFUND'
            )
          ),

        previous_status VARCHAR(30) NOT NULL,

        new_status VARCHAR(30) NOT NULL,

        reason VARCHAR(1000) NOT NULL
          CHECK (LENGTH(TRIM(reason)) > 0),

        evidence_reference VARCHAR(150),

        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

        CONSTRAINT chk_return_review_transition
          CHECK (
            (
              action = 'MARK_REVIEW'
              AND previous_status = 'REFUND_IN_PROGRESS'
              AND new_status = 'REVIEW'
            )
            OR
            (
              action = 'CONFIRM_REFUND'
              AND previous_status = 'REVIEW'
              AND new_status = 'COMPLETED'
            )
            OR
            (
              action = 'CONFIRM_NO_REFUND'
              AND previous_status = 'REVIEW'
              AND new_status = 'CANCELLED'
            )
          )
      )
    `);

    await queryRunner.query(`
      CREATE INDEX idx_return_review_events_request
      ON sale_return_review_events (request_id, id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [result] = await queryRunner.query(
      'SELECT COUNT(*)::int AS total FROM sale_return_review_events'
    );

    if (result.total > 0) {
      throw new Error(
        'No se puede eliminar el historial de revisiones'
      );
    }

    await queryRunner.query(
      'DROP TABLE sale_return_review_events'
    );
  }
}
