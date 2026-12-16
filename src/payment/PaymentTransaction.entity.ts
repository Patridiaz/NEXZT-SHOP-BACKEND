import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  CreateDateColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { Order, OrderStatus } from 'src/orders/order.entity';

export enum PaymentAttemptState {
  CREATING = 'CREATING',
  ACTIVE = 'ACTIVE',
  UNKNOWN = 'UNKNOWN',
  FAILED = 'FAILED',
  PROCESSED = 'PROCESSED',
  REVIEW = 'REVIEW',
}

@Entity()
@Index(
  'UQ_payment_commerce_order',
  ['commerceOrder'],
  { unique: true },
)
@Index(
  'UQ_payment_flow_order',
  ['flowOrder'],
  { unique: true },
)
@Index(
  'UQ_payment_open_attempt',
  ['orderId'],
  {
    unique: true,
    where: `"attemptState" IN ('CREATING', 'ACTIVE', 'UNKNOWN', 'REVIEW')`,
  },
)
export class PaymentTransaction {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Order, { nullable: false })
  @JoinColumn({ name: 'orderId' })
  order: Order;

  @Column({ type: 'int' })
  orderId: number;

  @Column({
    type: 'enum',
    enum: OrderStatus,
  })
  status: OrderStatus;

  @Column('decimal', {
    precision: 10,
    scale: 2,
  })
  amount: number;

  @Column({
    type: 'varchar',
    unique: true,
    nullable: true,
  })
  token: string | null;

  @Column({
    type: 'varchar',
    nullable: true,
  })
  commerceOrder: string | null;

  @Column({
    type: 'varchar',
    nullable: true,
  })
  flowOrder: string | null;

  @Column({
    type: 'varchar',
    length: 3,
    default: 'CLP',
  })
  currency: string;

  @Column({
    type: 'int',
    nullable: true,
  })
  providerStatus: number | null;

  @Column({
    type: 'varchar',
    nullable: true,
  })
  paymentUrl: string | null;

  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  confirmedAt: Date | null;

  @Column({
    type: 'timestamptz',
    nullable: true,
  })
  processedAt: Date | null;

  @Column({ default: false })
  requiresReview: boolean;

  @Column({
    type: 'text',
    nullable: true,
  })
  reviewReason: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: PaymentAttemptState.CREATING,
  })
  attemptState: PaymentAttemptState;

  @CreateDateColumn()
  createdAt: Date;
}
