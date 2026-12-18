import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserSessionVersion1797383651800 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE public."user"
      ADD COLUMN "sessionVersion" bigint NOT NULL DEFAULT 1
      CHECK ("sessionVersion" > 0),
      ADD COLUMN "sessionGeneration" uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid()
    `);

    // El default volátil inicializa cada fila previa. En adelante solo genera el trigger.
    await queryRunner.query('ALTER TABLE public."user" ALTER COLUMN "sessionGeneration" DROP DEFAULT');

    await queryRunner.query(`
      CREATE FUNCTION public.nextz_user_session_version()
      RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
      SET search_path = pg_catalog
      AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          NEW."sessionGeneration" := pg_catalog.gen_random_uuid();
          NEW."sessionVersion" := 1;
          RETURN NEW;
        END IF;

        IF NEW.id IS DISTINCT FROM OLD.id THEN
          RAISE EXCEPTION 'El identificador de cuenta es inmutable' USING ERRCODE = '23514';
        END IF;
        NEW."sessionGeneration" := OLD."sessionGeneration";
        IF ROW(NEW.password, NEW.email, NEW.role, NEW."isActive")
              IS DISTINCT FROM
              ROW(OLD.password, OLD.email, OLD.role, OLD."isActive") THEN
          NEW."sessionVersion" := OLD."sessionVersion" + 1;
        ELSE
          -- Impide que un UPDATE directo o una entidad obsoleta restaure la versión.
          NEW."sessionVersion" := OLD."sessionVersion";
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await queryRunner.query('REVOKE EXECUTE ON FUNCTION public.nextz_user_session_version() FROM PUBLIC');
    await queryRunner.query(`
      CREATE TRIGGER nextz_user_session_version
      BEFORE INSERT OR UPDATE ON public."user"
      FOR EACH ROW EXECUTE FUNCTION public.nextz_user_session_version()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TRIGGER nextz_user_session_version ON public."user"');
    await queryRunner.query('DROP FUNCTION public.nextz_user_session_version()');
    await queryRunner.query('ALTER TABLE public."user" DROP COLUMN "sessionGeneration", DROP COLUMN "sessionVersion"');
  }
}
