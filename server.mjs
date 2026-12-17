import { createServer } from 'node:http';
import { handleRequest } from './request-handler.mjs';

createServer(handleRequest).listen(3000, '127.0.0.1', () => {
  console.log('PDS Diary: http://127.0.0.1:3000');
});