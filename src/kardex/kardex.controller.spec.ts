import { KardexController } from './kardex.controller';
import { KardexMovementType } from './enums/kardex-movement-type.enum';

describe('Seguridad Kardex', () => {
  const service = {
    registerMovement: jest.fn(async dto => dto),
  };

  const controller = new KardexController(
    service as any,
  );

  const movement = {
    productId: 1,
    movementType: KardexMovementType.AJUSTE_POSITIVO,
    quantity: 5,
  };

  beforeEach(() => {
    service.registerMovement.mockClear();
  });

  it('utiliza el usuario autenticado', async () => {
    await controller.registerMovement(
      { ...movement },
      { user: { id: 10 } },
    );

    expect(service.registerMovement)
      .toHaveBeenCalledWith({
        ...movement,
        userId: 10,
      });
  });

  it('ignora el usuario enviado en el cuerpo', async () => {
    await controller.registerMovement(
      { ...movement, userId: 999 },
      { user: { id: 10 } },
    );

    expect(service.registerMovement)
      .toHaveBeenCalledWith({
        ...movement,
        userId: 10,
      });
  });

  it('rechaza solicitudes sin identidad', async () => {
    await expect(
      controller.registerMovement(
        { ...movement, userId: 999 },
        {},
      ),
    ).rejects.toThrow();

    expect(service.registerMovement)
      .not.toHaveBeenCalled();
  });

  it('rechaza identificadores invalidos', async () => {
    await expect(
      controller.registerMovement(
        { ...movement },
        { user: { id: -1 } },
      ),
    ).rejects.toThrow();

    expect(service.registerMovement)
      .not.toHaveBeenCalled();
  });

  it.each([
    KardexMovementType.SALIDA_VENTA,
    KardexMovementType.ENTRADA_CARGA_MASIVA,
    KardexMovementType.DEVOLUCION_CLIENTE,
  ])('rechaza movimientos comerciales manuales: %s',
    async movementType => {
      await expect(
        controller.registerMovement(
          { ...movement, movementType },
          { user: { id: 10 } },
        ),
      ).rejects.toThrow();

      expect(service.registerMovement)
        .not.toHaveBeenCalled();
    },
  );

});
