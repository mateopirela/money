// Servidor local, con el almacén en un archivo.
import { FileStore } from '../core/store.mjs';
import { makeServer } from './http.mjs';

const port = Number(process.env.PORT || 3000);
const store = new FileStore(process.env.LSE_STORE || new URL('../../.local/store.json', import.meta.url).pathname);
makeServer(store).listen(port, () => console.log(`http://localhost:${port}`));
