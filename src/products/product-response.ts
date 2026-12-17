import { Product } from './product.entity';

export function toPublicProduct(product: Product) {
  const availableStock = Math.max(
    0,
    Math.min(
      Number(product.stock),
      Number(product.maxStock),
    ),
  );

  const relation = (
    value?: { id: number; name: string } | null,
  ) => value
    ? { id: value.id, name: value.name }
    : null;

  return {
    id: product.id,
    code: product.code,
    name: product.name,
    description: product.description,
    category: product.category,
    imageUrl: product.imageUrl,
    price: Number(product.price),
    offerPrice: product.offerPrice == null
      ? null
      : Number(product.offerPrice),
    stock: availableStock,
    maxStock: availableStock,
    purchaseLimit: product.purchaseLimit,
    isVisible: product.isVisible,
    brand: relation(product.brand),
    game: relation(product.game),
    edition: relation(product.edition),
    rarity: relation(product.rarity),
    subdivision: relation(product.subdivision),
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}
