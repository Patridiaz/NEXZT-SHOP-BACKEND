import { withValidatedImage } from '../common/files/image-upload';
import { Controller, Get, Post, Body, Param, Patch, Delete, UseInterceptors, UploadedFile, Query, ParseEnumPipe, DefaultValuePipe, ParseIntPipe, NotFoundException, ParseFilePipe, MaxFileSizeValidator, FileTypeValidator, FileValidator, Res, BadRequestException, UseGuards, ForbiddenException, Req } from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto';

export class ExcelFileValidator extends FileValidator {
  isValid(file?: Express.Multer.File): boolean {
    if (!file) return false;

    return /\.xlsx$/i.test(file.originalname) &&
      Buffer.isBuffer(file.buffer) &&
      file.buffer.length >= 4 &&
      file.buffer.readUInt32LE(0) === 0x04034b50;
  }

  buildErrorMessage(): string {
    return 'El archivo debe ser un documento XLSX valido.';
  }
}

import { UpdateProductDto } from './dto/update-product.dto';
import { ProductService } from './products.service';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { ProductCategory } from './enums/product-category.enum';
import { Product } from './product.entity';
import { toPublicProduct } from './product-response';
import { ExcelService } from 'src/excel/excel.service';
import type { Response } from 'express';
import { GetProductsByIdsDto } from './dto/get-products-by-ids.dto';
import { Public } from 'src/auth/public.decorator';
import { multerOptions } from './multer.config';
import { Roles } from 'src/auth/roles.decorator';
import { RolesGuard } from 'src/auth/roles.guard';
import { UserRole } from 'src/users/user.entity';

@Controller('products')
export class ProductController {
  constructor(
    private readonly productService: ProductService,
    private readonly excelService: ExcelService,
  ) { }

  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @UseInterceptors(FileInterceptor('file', multerOptions))
  create(
    @UploadedFile() file: Express.Multer.File,
    @Body() createProductDto: CreateProductDto
  ) {
    return withValidatedImage(file, image =>
      this.productService.create(
        createProductDto, image!,
      ),
    );
  }


  @Public()
  @Get()
  async findAll(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
    @Query('search') search?: string,
    @Query('category') category?: string,
    @Query('game') game?: string,
    @Query('sort') sort?: string,
    @Query('order') order?: 'ASC' | 'DESC',
    @Query('brandId', new ParseIntPipe({ optional: true })) brandId?: number,
    @Query('gameId', new ParseIntPipe({ optional: true })) gameId?: number,
    @Query('editionId', new ParseIntPipe({ optional: true })) editionId?: number,
    @Query('rarityId', new ParseIntPipe({ optional: true })) rarityId?: number,
    @Query('subdivisionId', new ParseIntPipe({ optional: true })) subdivisionId?: number,
    @Query('code') code?: string,
    @Query('name') name?: string,
    @Query('showHidden') showHidden?: string,
    @Query('stockStatus') stockStatus?: 'low' | 'out',
    @Req() req?: any,
  ) {
    const isAdmin =
      req?.user?.role === UserRole.ADMIN;

    const result = await this.productService.findAll({
      page: Math.max(1, page),
      limit: Math.max(1, Math.min(limit, 200)),
      search,
      category,
      game,
      brandId,
      gameId,
      editionId,
      rarityId,
      subdivisionId,
      sort,
      order,
      code,
      name,
      showHidden:
        req?.user?.role === UserRole.ADMIN &&
        showHidden === 'true',
      stockStatus: isAdmin ? stockStatus : undefined,
    });

    return isAdmin
      ? result
      : {
          total: result.total,
          data: result.data.map(toPublicProduct),
        };
  }
  @Public()
  @Get('filter-by')
  async findByFilter(
    @Query('game') game?: string,
    @Query('category') category?: string,
  ) {
    const products =
      await this.productService.findByFilter({ game, category });

    return products.map(toPublicProduct);
  }

  @Public()
  @Get('random')
  async findRandom(
    @Query('limit', new DefaultValuePipe(3), ParseIntPipe)
    limit: number,
  ) {
    const products = await this.productService.findRandom(
      Math.max(1, Math.min(limit, 50)),
    );

    return products.map(toPublicProduct);
  }

  @Public()
  @Get('barcode/:barcode')
  async findByBarcode(
    @Param('barcode') barcode: string,
    @Req() req: any,
  ) {
    const isAdmin =
      req?.user?.role === UserRole.ADMIN;

    const product = await this.productService.findByBarcode(
      barcode,
      isAdmin,
    );

    return isAdmin ? product : toPublicProduct(product);
  }

  // --- Endpoints de Carga Masiva y Alertas ---
  @Post('alerts/check')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async checkStockAlerts() {
    return this.productService.checkStockAlerts();
  }

  @Get('bulk/template')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  async downloadTemplate(@Res() res: Response) {
    const buffer = await this.excelService.generateProductTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=plantilla_productos.xlsx');
    res.send(buffer);
  }

  @Public()
  @Get(':id')
  async findOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
  ) {
    const isAdmin =
      req?.user?.role === UserRole.ADMIN;

    const product = await this.productService.findOne(
      id,
      isAdmin,
    );

    return isAdmin ? product : toPublicProduct(product);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @UseInterceptors(FileInterceptor('file', multerOptions))
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateProductDto: UpdateProductDto,
    @UploadedFile() file?: Express.Multer.File,
    @Req() req?: any,
  ) {
    return withValidatedImage(file, image =>
      this.productService.update(
        id, updateProductDto, image, req?.user?.id,
      ),
    );
  }

  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  remove(@Param('id') id: string) {
    return this.productService.remove(+id);
  }

  @Post('bulk/preview')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @UseInterceptors(FileInterceptor('file', {
    limits: {
      fileSize: 10 * 1024 * 1024,
      files: 1,
      fields: 5,
      parts: 6,
    },
  }))
  async bulkPreview(
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 10 * 1024 * 1024 }),
          new ExcelFileValidator({}),
        ],
      }),
    ) file: Express.Multer.File,
  ) {
    return this.productService.bulkPreview(file.buffer);
  }

  @Post('bulk')
  @UseGuards(RolesGuard)
  @Roles(UserRole.ADMIN)
  @UseInterceptors(FileInterceptor('file', {
    limits: {
      fileSize: 10 * 1024 * 1024,
      files: 1,
      fields: 5,
      parts: 6,
    },
  }))
  async bulkCreate(
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: 10 * 1024 * 1024 }),
          new ExcelFileValidator({}),
        ],
      }),
    ) file: Express.Multer.File,
  ) {
    return this.productService.bulkCreate(file.buffer);
  }

  @Public()
  @Post('by-ids')
  async findByIds(
    @Body() body: GetProductsByIdsDto,
    @Req() req: any,
  ) {
    const isAdmin =
      req?.user?.role === UserRole.ADMIN;

    const products = await this.productService.findByIds(
      body.ids,
      isAdmin,
    );

    return isAdmin
      ? products
      : products.map(toPublicProduct);
  }
}
