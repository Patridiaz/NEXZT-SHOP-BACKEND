import {
  registerDecorator,
  ValidationOptions,
} from 'class-validator';

export function IsSecurePassword(
  validationOptions?: ValidationOptions,
) {
  return function (
    object: object,
    propertyName: string,
  ) {
    registerDecorator({
      name: 'isSecurePassword',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          if (typeof value !== 'string') {
            return false;
          }

          return (
            Array.from(value).length >= 15 &&
            Buffer.byteLength(value, 'utf8') <= 72
          );
        },
        defaultMessage(): string {
          return 'La contraseña debe tener al menos 15 caracteres y no superar los 72 bytes.';
        },
      },
    });
  };
}
