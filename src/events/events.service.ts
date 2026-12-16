import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Event } from './event.entity';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';

@Injectable()
export class EventsService {
  constructor(
    @InjectRepository(Event)
    private readonly eventRepo: Repository<Event>,
  ) {}

  async create(
    dto: CreateEventDto,
    file: Express.Multer.File,
  ): Promise<Event> {
    if (!file?.filename) {
      throw new BadRequestException(
        'La imagen del evento es obligatoria',
      );
    }

    const event = this.eventRepo.create({
      ...dto,
      imageUrl: `/uploads/${file.filename}`,
    });

    return this.eventRepo.save(event);
  }

  findAll(): Promise<Event[]> {
    return this.eventRepo.find({
      order: { date: 'DESC' },
    });
  }

  async findOne(id: number): Promise<Event> {
    const event = await this.eventRepo.findOneBy({
      id,
    });

    if (!event) {
      throw new NotFoundException(
        'Evento no encontrado',
      );
    }

    return event;
  }

  async update(
    id: number,
    dto: UpdateEventDto,
    file?: Express.Multer.File,
  ): Promise<Event> {
    const event = await this.eventRepo.preload({
      id,
      ...dto,
    });

    if (!event) {
      throw new NotFoundException(
        'Evento no encontrado',
      );
    }

    if (file?.filename) {
      event.imageUrl = `/uploads/${file.filename}`;
    }

    return this.eventRepo.save(event);
  }

  async remove(id: number): Promise<void> {
    const event = await this.findOne(id);

    await this.eventRepo.remove(event);
  }
}
