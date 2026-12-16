import { PaymentAccessService } from './payment-access.service';
import { NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { EntityManager } from 'typeorm';

describe('PaymentAccessService', () => {
  let service: PaymentAccessService;
  let manager: EntityManager;
  let order: any;

  const validToken = 'a'.repeat(64);

  const validHash = createHash('sha256')
    .update(validToken)
    .digest('hex');

  beforeEach(() => {
    service = new PaymentAccessService();

    order = {
      id: 1,
      userId: 10,
      guestAccessTokenHash: validHash,
      guestAccessExpiresAt: new Date(
        Date.now() + 60000,
      ),
    };

    const queryBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getOne: jest.fn(async () => order),
    };

    manager = {
      getRepository: jest.fn(() => ({
        createQueryBuilder: jest.fn(
          () => queryBuilder,
        ),
      })),
    } as unknown as EntityManager;
  });

  it('permite al propietario autenticado', async () => {
    await expect(
      service.assertAccess(manager, 1, 10),
    ).resolves.toBeUndefined();
  });

  it('rechaza a otro usuario sin credencial', async () => {
    await expect(
      service.assertAccess(manager, 1, 20),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza solicitudes anonimas sin token', async () => {
    await expect(
      service.assertAccess(manager, 1),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('permite una credencial de invitado valida', async () => {
    order.userId = null;

    await expect(
      service.assertAccess(
        manager, 1, undefined, validToken,
      ),
    ).resolves.toBeUndefined();
  });

  it('rechaza una credencial incorrecta', async () => {
    await expect(
      service.assertAccess(
        manager, 1, undefined, 'b'.repeat(64),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza credenciales expiradas', async () => {
    order.guestAccessExpiresAt = new Date(
      Date.now() - 60000,
    );

    await expect(
      service.assertAccess(
        manager, 1, undefined, validToken,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza tokens con formato invalido', async () => {
    await expect(
      service.assertAccess(
        manager, 1, undefined, 'invalid-token',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza pedidos inexistentes', async () => {
    order = null;

    await expect(
      service.assertAccess(manager, 1, 10),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza identificadores negativos', async () => {
    await expect(
      service.assertAccess(manager, -1, 10),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza credenciales revocadas', async () => {
    order.guestAccessTokenHash = null;

    await expect(
      service.assertAccess(
        manager, 1, undefined, validToken,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
