import { Product } from './product.entity';
import { toPublicProduct } from './product-response';

describe('Respuesta publica de productos', () => {
  function fixture(): Product {
    return Object.assign(new Product(), {
      id: 1,
      code: 'TEST-001',
      name: 'Producto de prueba',
      price: '1000.00',
      offerPrice: '800.00',
      costPrice: '500.00',
      stock: 50,
      maxStock: 10,
      minStock: 5,
      purchaseLimit: 3,
      isVisible: true,
    });
  }

  it('no expone el costo de adquisicion', () => {
    const result = toPublicProduct(fixture());

    expect(result).not.toHaveProperty('costPrice');
  });

  it('no expone el stock minimo interno', () => {
    const result = toPublicProduct(fixture());

    expect(result).not.toHaveProperty('minStock');
  });

  it('limita el stock a la disponibilidad web', () => {
    const result = toPublicProduct(fixture());

    expect(result.stock).toBe(10);
    expect(result.maxStock).toBe(10);
  });

  it('respeta el stock fisico cuando es menor', () => {
    const product = fixture();
    product.stock = 2;

    expect(toPublicProduct(product).stock).toBe(2);
  });

  it('no devuelve disponibilidad negativa', () => {
    const product = fixture();
    product.stock = -1;

    expect(toPublicProduct(product).stock).toBe(0);
  });

  it('conserva los precios publicos y limite de compra', () => {
    const result = toPublicProduct(fixture());

    expect(result.price).toBe(1000);
    expect(result.offerPrice).toBe(800);
    expect(result.purchaseLimit).toBe(3);
  });
});
