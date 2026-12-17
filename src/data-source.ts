import 'dotenv/config';
import { DataSource, DataSourceOptions } from 'typeorm';

export const dataSourceOptions: DataSourceOptions = {
  type: 'postgres',
  host: process.env.DB_HOST || 'postgres',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,

  ssl: process.env.DB_SSL === 'true',

  entities: ['dist/**/*.entity.js'],
  migrations: ['dist/db/migrations/*.js'],

  synchronize: false,
  dropSchema: false,
  migrationsRun: false,
};

const dataSource = new DataSource(dataSourceOptions);

export default dataSource;
