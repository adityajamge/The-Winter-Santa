import express from 'express';
import { healthPath, healthResponse } from './health.ts';

const app = express();
const host = '127.0.0.1';
const port = Number(process.env.API_PORT ?? '3001');

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('API_PORT must be an integer between 1 and 65535.');
}

app.get(healthPath, (_request, response) => {
  response.json(healthResponse);
});

app.listen(port, host).once('listening', () => {
  console.log(`API listening at http://${host}:${port}`);
});
