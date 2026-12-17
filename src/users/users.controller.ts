
import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  UseGuards,
  ParseIntPipe,
  NotFoundException,
} from '@nestjs/common';

import { UsersService } from './users.service';
import { UserRole } from './user.entity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { toSafeUser } from './user-response';
import { AdminUpdateUserDto } from './dto/admin-update-user.dto';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
  ) {}

  @Get()
  async findAll() {
    const users = await this.usersService.findAll();

    return users.map(toSafeUser);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateData: AdminUpdateUserDto,
  ) {
    const user = await this.usersService.update(
      id,
      updateData,
    );

    if (!user) {
      throw new NotFoundException(
        'Usuario no encontrado',
      );
    }

    return toSafeUser(user);
  }
}
