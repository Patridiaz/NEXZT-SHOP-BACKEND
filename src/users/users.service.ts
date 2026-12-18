import {
  Injectable,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from './user.entity';
import * as bcrypt from 'bcrypt';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private usersRepository: Repository<User>,
  ) { }

  async create(name: string, email: string, password: string, role: UserRole = UserRole.CUSTOMER): Promise<User> {
    const hashed = await bcrypt.hash(password, 10);
    const user = this.usersRepository.create({ name, email, password: hashed, role });
    return this.usersRepository.save(user);
  }


  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { email } });
  }


  async findById(id: number): Promise<User | null> {
    return this.usersRepository.createQueryBuilder('account')
      .addSelect(['account.sessionVersion', 'account.sessionGeneration'])
      .where('account.id = :id', { id })
      .getOne();
  }

  async findAll(): Promise<User[]> {
    return this.usersRepository.find({
      order: { id: 'DESC' }
    });
  }

  async update(id: number, data: Partial<User>): Promise<User | null> {
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      id > 2147483647
    ) {
      throw new BadRequestException('Usuario invalido');
    }

    const updateData = { ...data };

    if (updateData.password) {
      updateData.password = await bcrypt.hash(
        updateData.password, 10,
      );
    }

    return this.usersRepository.manager.transaction(
      async manager => {
        const repository = manager.getRepository(User);

        await manager.query(
          'SELECT pg_advisory_xact_lock(731207)',
        );

        const current = await repository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!current) {
          return null;
        }

        const nextRole =
          updateData.role ?? current.role;

        const nextActive =
          updateData.isActive ?? current.isActive;

        if (
          current.role === UserRole.ADMIN &&
          current.isActive &&
          (
            nextRole !== UserRole.ADMIN ||
            !nextActive
          )
        ) {
          const activeAdmins = await repository.count({
            where: {
              role: UserRole.ADMIN,
              isActive: true,
            },
          });

          if (activeAdmins <= 1) {
            throw new ConflictException(
              'No se puede desactivar o modificar el rol del ultimo administrador activo',
            );
          }
        }

        if (
          updateData.password ||
          (
            updateData.email !== undefined &&
            updateData.email !== current.email
          ) ||
          nextActive === false
        ) {
          updateData.resetPasswordToken = null;
          updateData.resetPasswordExpires = null;
        }

        if (Object.keys(updateData).length > 0) {
          await repository.update(id, updateData);
        }

        return repository.findOne({
          where: { id },
        });
      },
    );
  }
}
