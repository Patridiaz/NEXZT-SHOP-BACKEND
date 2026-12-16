import { BadRequestException } from '@nestjs/common';
import { UnauthorizedException } from '@nestjs/common';
import { Controller, Get, Post, Body, Query, UseGuards, Req } from '@nestjs/common';
import { KardexService } from './kardex.service';
import { CreateKardexMovementDto } from './dto/create-kardex-movement.dto';
import { RolesGuard } from 'src/auth/roles.guard';
import { Roles } from 'src/auth/roles.decorator';
import { UserRole } from 'src/users/user.entity';
import { KardexMovementType } from './enums/kardex-movement-type.enum';

@Controller('kardex')
@UseGuards(RolesGuard)
@Roles(UserRole.ADMIN)
export class KardexController {
  constructor(private readonly kardexService: KardexService) {}

  @Post('movement')
  async registerMovement(@Body() dto: CreateKardexMovementDto, @Req() req: any) {
    const userId = req.user?.id;

    if (
      !Number.isSafeInteger(userId) ||
      userId <= 0
    ) {
      throw new UnauthorizedException();
    }

    const allowedTypes = [
      KardexMovementType.ENTRADA_COMPRA,
      KardexMovementType.AJUSTE_POSITIVO,
      KardexMovementType.AJUSTE_NEGATIVO,
      KardexMovementType.DEVOLUCION_PROVEEDOR,
      KardexMovementType.PERDIDA_DANO,
    ];

    if (!allowedTypes.includes(dto.movementType)) {
      throw new BadRequestException(
        'Movimiento reservado para operaciones comerciales',
      );
    }

    return this.kardexService.registerMovement({
      ...dto,
      userId,
    });
  }

  @Get()
  async findAll(
    @Query('productId') productId?: string,
    @Query('movementType') movementType?: KardexMovementType,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.kardexService.findAll({
      productId: productId ? +productId : undefined,
      movementType,
      search,
      page: page ? +page : 1,
      limit: limit ? +limit : 15,
    });
  }

  @Get('summary')
  async getSummary() {
    return this.kardexService.getInventorySummary();
  }
}
