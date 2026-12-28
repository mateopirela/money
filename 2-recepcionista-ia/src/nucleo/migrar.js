import { crearDb, migrar } from './db.js';
if (!process.env.DATABASE_URL) {
  console.log('Sin DATABASE_URL: no hay nada que migrar (en local la base se crea sola).');
} else {
  const db = await crearDb({ url: process.env.DATABASE_URL });
  await migrar(db);
  await db.cerrar();
  console.log('Base de datos lista.');
}
