import { Product } from '../products/product.entity';
import { toPublicProduct } from '../products/product-response';

export function toSafeCartItem(item: {
  id: number;
  quantity: number;
  product: Product;
}) {
  return {
    id: item.id,
    quantity: item.quantity,
    product: toPublicProduct(item.product),
  };
}
