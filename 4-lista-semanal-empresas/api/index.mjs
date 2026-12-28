import { makeCtx } from '../src/core/util.mjs';
import { openStore } from '../src/core/store.mjs';
import { handle } from '../src/web/app.mjs';

let store;

export default {
  fetch(request) {
    store ??= openStore(process.env);
    return handle(request, makeCtx({ store }));
  },
};
