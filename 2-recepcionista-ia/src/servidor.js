import http from 'node:http';
import { appUnica } from './app.js';
import { manejadorNode } from './nucleo/http.js';
const puerto = Number(process.env.PORT || 3000);
await appUnica();
http.createServer(manejadorNode(appUnica)).listen(puerto, () => console.log(`Escuchando en http://localhost:${puerto}`));
