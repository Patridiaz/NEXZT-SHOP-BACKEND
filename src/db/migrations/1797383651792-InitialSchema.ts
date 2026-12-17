import { MigrationInterface, QueryRunner } from "typeorm";

export class InitialSchema1797383651792 implements MigrationInterface {
    name = 'InitialSchema1797383651792'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TYPE "public"."user_role_enum" AS ENUM('customer', 'admin')`);
        await queryRunner.query(`CREATE TABLE "user" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "email" character varying NOT NULL, "password" character varying NOT NULL, "rut" character varying, "phone" character varying, "address" character varying, "city" character varying, "commune" character varying, "role" "public"."user_role_enum" NOT NULL DEFAULT 'customer', "isActive" boolean NOT NULL DEFAULT true, "resetPasswordToken" character varying, "resetPasswordExpires" TIMESTAMP, CONSTRAINT "UQ_e12875dfb3b1d92d7d7c5377e22" UNIQUE ("email"), CONSTRAINT "PK_cace4a159ff9f2512dd42373760" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "brands" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, CONSTRAINT "UQ_96db6bbbaa6f23cad26871339b6" UNIQUE ("name"), CONSTRAINT "PK_b0c437120b624da1034a81fc561" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "subdivisions" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "description" character varying, "order" integer NOT NULL DEFAULT '0', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_aaa2ae21bb92551070d529229ff" UNIQUE ("name"), CONSTRAINT "PK_f521e4439b27c529d97c90d1907" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "games" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "showInNavbar" boolean NOT NULL DEFAULT true, "order" integer NOT NULL DEFAULT '0', CONSTRAINT "UQ_28639e6be5f363b0257ec04e14f" UNIQUE ("name"), CONSTRAINT "PK_c9b16b62917b5595af982d66337" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "editions" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "game_id" integer, CONSTRAINT "PK_a04f035dd7a1c3f344481cb6a2e" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."products_category_enum" AS ENUM('carta', 'figura', 'accesorio', 'sellado')`);
        await queryRunner.query(`CREATE TABLE "products" ("id" SERIAL NOT NULL, "code" character varying(50) NOT NULL, "name" character varying NOT NULL, "description" character varying, "category" "public"."products_category_enum", "imageUrl" character varying, "price" numeric(10,2) NOT NULL, "offerPrice" numeric(10,2), "barcode" character varying(100), "costPrice" numeric(10,2) NOT NULL DEFAULT '0', "stock" integer NOT NULL, "minStock" integer NOT NULL DEFAULT '5', "maxStock" integer NOT NULL DEFAULT '100', "purchaseLimit" integer, "isVisible" boolean NOT NULL DEFAULT true, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "brandId" integer NOT NULL, "game_id" integer, "edition_id" integer, "rarity_id" integer, "subdivision_id" integer, CONSTRAINT "UQ_7cfc24d6c24f0ec91294003d6b8" UNIQUE ("code"), CONSTRAINT "UQ_adfc522baf9d9b19cd7d9461b7e" UNIQUE ("barcode"), CONSTRAINT "PK_0806c755e0aca124e67c0cf6d7d" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "rarities" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, CONSTRAINT "UQ_d3792795055b72559842da60fbc" UNIQUE ("name"), CONSTRAINT "PK_3cfe9c644b91efadc144dd1c943" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "settings" ("key" character varying NOT NULL, "value" text NOT NULL, CONSTRAINT "PK_c8639b7626fa94ba8265628f214" PRIMARY KEY ("key"))`);
        await queryRunner.query(`CREATE TABLE "order_item" ("id" SERIAL NOT NULL, "quantity" integer NOT NULL, "price" numeric(10,2) NOT NULL, "orderId" integer, "productId" integer, CONSTRAINT "PK_d01158fe15b1ead5c26fd7f4e90" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "commune" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "fixedShippingCost" numeric(10,0), "isDispatchAvailable" boolean NOT NULL DEFAULT true, "regionId" integer, CONSTRAINT "PK_bc512eb8412b43c9dc6e2c9e683" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "region" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "romanNumber" character varying, CONSTRAINT "PK_5f48ffc3af96bc486f5f3f3a6da" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."order_status_enum" AS ENUM('PENDIENTE', 'PAGADO', 'CANCELADO')`);
        await queryRunner.query(`CREATE TYPE "public"."order_deliverystatus_enum" AS ENUM('PREPARING', 'READY_FOR_PICKUP', 'DISPATCHED', 'SHIPPED', 'DELIVERED')`);
        await queryRunner.query(`CREATE TABLE "order" ("id" SERIAL NOT NULL, "orderCode" character varying, "userId" integer, "guestEmail" character varying, "channel" character varying NOT NULL DEFAULT 'WEB', "paymentMethod" character varying NOT NULL DEFAULT 'WEBPAY', "customerName" character varying, "customerRut" character varying, "customerEmail" character varying, "customerPhone" character varying, "sellerId" integer, "cashReceived" numeric(10,0) NOT NULL DEFAULT '0', "changeGiven" numeric(10,0) NOT NULL DEFAULT '0', "shippingAddress" character varying, "shippingCost" numeric(10,0) NOT NULL DEFAULT '0', "total" numeric(10,0) NOT NULL, "status" "public"."order_status_enum" NOT NULL DEFAULT 'PENDIENTE', "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "expiresAt" TIMESTAMP, "deliveryStatus" "public"."order_deliverystatus_enum" NOT NULL DEFAULT 'PREPARING', "regionId" integer, "communeId" integer, CONSTRAINT "UQ_cee790b609c1fcf83f3345d964d" UNIQUE ("orderCode"), CONSTRAINT "PK_1031171c13130102495201e3e20" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."payment_transaction_status_enum" AS ENUM('PENDIENTE', 'PAGADO', 'CANCELADO')`);
        await queryRunner.query(`CREATE TABLE "payment_transaction" ("id" SERIAL NOT NULL, "status" "public"."payment_transaction_status_enum" NOT NULL, "amount" numeric(10,2) NOT NULL, "token" character varying NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "orderId" integer, CONSTRAINT "UQ_54c8b96421c7e8f4737b9399aa6" UNIQUE ("token"), CONSTRAINT "PK_82c3470854cf4642dfb0d7150cd" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "credit_notes" ("id" SERIAL NOT NULL, "noteCode" character varying, "amount" numeric(10,0) NOT NULL, "reason" text NOT NULL, "customerEmail" character varying NOT NULL, "customerPhone" character varying, "cancelledBy" character varying NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "order_id" integer, CONSTRAINT "UQ_53ef2d316c0723dca8223dcc151" UNIQUE ("noteCode"), CONSTRAINT "PK_4933888a20b5469e119ad74b9e9" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TYPE "public"."kardex_movementtype_enum" AS ENUM('ENTRADA_COMPRA', 'ENTRADA_CARGA_MASIVA', 'SALIDA_VENTA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO', 'DEVOLUCION_CLIENTE', 'DEVOLUCION_PROVEEDOR', 'PERDIDA_DANO')`);
        await queryRunner.query(`CREATE TABLE "kardex" ("id" SERIAL NOT NULL, "movementType" "public"."kardex_movementtype_enum" NOT NULL, "quantity" integer NOT NULL, "previousStock" integer NOT NULL, "newStock" integer NOT NULL, "unitCost" numeric(10,2) NOT NULL DEFAULT '0', "totalValue" numeric(10,2) NOT NULL DEFAULT '0', "reference" character varying(150), "notes" text, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "product_id" integer NOT NULL, "user_id" integer, CONSTRAINT "PK_ca0b846246b435ff5032b73202b" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "events" ("id" SERIAL NOT NULL, "title" character varying NOT NULL, "description" text NOT NULL, "date" date NOT NULL, "imageUrl" character varying NOT NULL, "location" character varying, "address" character varying, "latitude" numeric(10,7), "longitude" numeric(10,7), "placeId" character varying, "isFeatured" boolean NOT NULL DEFAULT false, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_40731c7151fe4be3116e45ddf73" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "guest_cart_item" ("id" SERIAL NOT NULL, "guestId" character varying NOT NULL, "quantity" integer NOT NULL, "productId" integer, CONSTRAINT "PK_14c2f2a7f0e1c0f5ed20f4f2ca7" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "cart_item" ("id" SERIAL NOT NULL, "quantity" integer NOT NULL DEFAULT '1', "userId" integer, "productId" integer, CONSTRAINT "PK_bd94725aa84f8cf37632bcde997" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "carousel_item" ("id" SERIAL NOT NULL, "imageUrl" character varying NOT NULL, "title" character varying, "description" character varying, "link" character varying, "order" integer NOT NULL DEFAULT '0', "isActive" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_65f16fe43ab5fd9d477e88a02e1" PRIMARY KEY ("id"))`);
        await queryRunner.query(`CREATE TABLE "game_subdivisions" ("game_id" integer NOT NULL, "subdivision_id" integer NOT NULL, CONSTRAINT "PK_7348ae36fb49453b46a748feeb3" PRIMARY KEY ("game_id", "subdivision_id"))`);
        await queryRunner.query(`CREATE INDEX "IDX_0aedb07d2980d42d0ba0de20a8" ON "game_subdivisions" ("game_id") `);
        await queryRunner.query(`CREATE INDEX "IDX_6a7231b1839114cb2c07d98219" ON "game_subdivisions" ("subdivision_id") `);
        await queryRunner.query(`ALTER TABLE "editions" ADD CONSTRAINT "FK_800a218d5c2ee5f1db63dd57312" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_ea86d0c514c4ecbb5694cbf57df" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_c9d1eb03e1a31f43732f0ba8d81" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_7c7450ff5c7674891273b709eef" FOREIGN KEY ("edition_id") REFERENCES "editions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_c2600f8c2352a1a374dfbe6eb3a" FOREIGN KEY ("rarity_id") REFERENCES "rarities"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "products" ADD CONSTRAINT "FK_3ec48cc8f29f78c7a4c2dde6772" FOREIGN KEY ("subdivision_id") REFERENCES "subdivisions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_item" ADD CONSTRAINT "FK_646bf9ece6f45dbe41c203e06e0" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order_item" ADD CONSTRAINT "FK_904370c093ceea4369659a3c810" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "commune" ADD CONSTRAINT "FK_f82ab3c087967e3033312535ed2" FOREIGN KEY ("regionId") REFERENCES "region"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order" ADD CONSTRAINT "FK_caabe91507b3379c7ba73637b84" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order" ADD CONSTRAINT "FK_8a583acc24e13bcf84b1b9d0d20" FOREIGN KEY ("sellerId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order" ADD CONSTRAINT "FK_a004be43b2cf063ac931765c9e6" FOREIGN KEY ("regionId") REFERENCES "region"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "order" ADD CONSTRAINT "FK_833efdcbdc276889e87f4dfa32b" FOREIGN KEY ("communeId") REFERENCES "commune"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "payment_transaction" ADD CONSTRAINT "FK_eec1bdc9c06ce2fcd67cd79082b" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "credit_notes" ADD CONSTRAINT "FK_12a0a4e4c6545da6b1130fd3771" FOREIGN KEY ("order_id") REFERENCES "order"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "kardex" ADD CONSTRAINT "FK_87a898ca5c51fe649c6f46a25b3" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "kardex" ADD CONSTRAINT "FK_469b414c99edb70efb1950e4f3a" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "guest_cart_item" ADD CONSTRAINT "FK_f17245c3acd5eb2d5923ed46543" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "cart_item" ADD CONSTRAINT "FK_158f0325ccf7f68a5b395fa2f6a" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "cart_item" ADD CONSTRAINT "FK_75db0de134fe0f9fe9e4591b7bf" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
        await queryRunner.query(`ALTER TABLE "game_subdivisions" ADD CONSTRAINT "FK_0aedb07d2980d42d0ba0de20a81" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE CASCADE ON UPDATE CASCADE`);
        await queryRunner.query(`ALTER TABLE "game_subdivisions" ADD CONSTRAINT "FK_6a7231b1839114cb2c07d982199" FOREIGN KEY ("subdivision_id") REFERENCES "subdivisions"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "game_subdivisions" DROP CONSTRAINT "FK_6a7231b1839114cb2c07d982199"`);
        await queryRunner.query(`ALTER TABLE "game_subdivisions" DROP CONSTRAINT "FK_0aedb07d2980d42d0ba0de20a81"`);
        await queryRunner.query(`ALTER TABLE "cart_item" DROP CONSTRAINT "FK_75db0de134fe0f9fe9e4591b7bf"`);
        await queryRunner.query(`ALTER TABLE "cart_item" DROP CONSTRAINT "FK_158f0325ccf7f68a5b395fa2f6a"`);
        await queryRunner.query(`ALTER TABLE "guest_cart_item" DROP CONSTRAINT "FK_f17245c3acd5eb2d5923ed46543"`);
        await queryRunner.query(`ALTER TABLE "kardex" DROP CONSTRAINT "FK_469b414c99edb70efb1950e4f3a"`);
        await queryRunner.query(`ALTER TABLE "kardex" DROP CONSTRAINT "FK_87a898ca5c51fe649c6f46a25b3"`);
        await queryRunner.query(`ALTER TABLE "credit_notes" DROP CONSTRAINT "FK_12a0a4e4c6545da6b1130fd3771"`);
        await queryRunner.query(`ALTER TABLE "payment_transaction" DROP CONSTRAINT "FK_eec1bdc9c06ce2fcd67cd79082b"`);
        await queryRunner.query(`ALTER TABLE "order" DROP CONSTRAINT "FK_833efdcbdc276889e87f4dfa32b"`);
        await queryRunner.query(`ALTER TABLE "order" DROP CONSTRAINT "FK_a004be43b2cf063ac931765c9e6"`);
        await queryRunner.query(`ALTER TABLE "order" DROP CONSTRAINT "FK_8a583acc24e13bcf84b1b9d0d20"`);
        await queryRunner.query(`ALTER TABLE "order" DROP CONSTRAINT "FK_caabe91507b3379c7ba73637b84"`);
        await queryRunner.query(`ALTER TABLE "commune" DROP CONSTRAINT "FK_f82ab3c087967e3033312535ed2"`);
        await queryRunner.query(`ALTER TABLE "order_item" DROP CONSTRAINT "FK_904370c093ceea4369659a3c810"`);
        await queryRunner.query(`ALTER TABLE "order_item" DROP CONSTRAINT "FK_646bf9ece6f45dbe41c203e06e0"`);
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "FK_3ec48cc8f29f78c7a4c2dde6772"`);
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "FK_c2600f8c2352a1a374dfbe6eb3a"`);
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "FK_7c7450ff5c7674891273b709eef"`);
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "FK_c9d1eb03e1a31f43732f0ba8d81"`);
        await queryRunner.query(`ALTER TABLE "products" DROP CONSTRAINT "FK_ea86d0c514c4ecbb5694cbf57df"`);
        await queryRunner.query(`ALTER TABLE "editions" DROP CONSTRAINT "FK_800a218d5c2ee5f1db63dd57312"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_6a7231b1839114cb2c07d98219"`);
        await queryRunner.query(`DROP INDEX "public"."IDX_0aedb07d2980d42d0ba0de20a8"`);
        await queryRunner.query(`DROP TABLE "game_subdivisions"`);
        await queryRunner.query(`DROP TABLE "carousel_item"`);
        await queryRunner.query(`DROP TABLE "cart_item"`);
        await queryRunner.query(`DROP TABLE "guest_cart_item"`);
        await queryRunner.query(`DROP TABLE "events"`);
        await queryRunner.query(`DROP TABLE "kardex"`);
        await queryRunner.query(`DROP TYPE "public"."kardex_movementtype_enum"`);
        await queryRunner.query(`DROP TABLE "credit_notes"`);
        await queryRunner.query(`DROP TABLE "payment_transaction"`);
        await queryRunner.query(`DROP TYPE "public"."payment_transaction_status_enum"`);
        await queryRunner.query(`DROP TABLE "order"`);
        await queryRunner.query(`DROP TYPE "public"."order_deliverystatus_enum"`);
        await queryRunner.query(`DROP TYPE "public"."order_status_enum"`);
        await queryRunner.query(`DROP TABLE "region"`);
        await queryRunner.query(`DROP TABLE "commune"`);
        await queryRunner.query(`DROP TABLE "order_item"`);
        await queryRunner.query(`DROP TABLE "settings"`);
        await queryRunner.query(`DROP TABLE "rarities"`);
        await queryRunner.query(`DROP TABLE "products"`);
        await queryRunner.query(`DROP TYPE "public"."products_category_enum"`);
        await queryRunner.query(`DROP TABLE "editions"`);
        await queryRunner.query(`DROP TABLE "games"`);
        await queryRunner.query(`DROP TABLE "subdivisions"`);
        await queryRunner.query(`DROP TABLE "brands"`);
        await queryRunner.query(`DROP TABLE "user"`);
        await queryRunner.query(`DROP TYPE "public"."user_role_enum"`);
    }

}
