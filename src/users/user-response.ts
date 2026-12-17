import { User } from './user.entity';

export function toSafeUser(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    rut: user.rut,
    phone: user.phone,
    address: user.address,
    city: user.city,
    commune: user.commune,
    role: user.role,
    isActive: user.isActive,
  };
}
