import { MongoBackend } from '@agendajs/mongo-backend';
import { Agenda } from 'agenda';
import { MongoClient } from 'mongodb';

const client = await MongoClient.connect(process.argv[2]);
const agenda = new Agenda({
  backend: new MongoBackend({ mongo: client.db(process.argv[3]), collection: '_jobs', logCollection: '_jobLogs' }),
  processEvery: 50,
});
agenda.define(
  'test.crash.v1',
  async () => {
    process.send('running');
    await new Promise(() => {});
  },
  { lockLifetime: 250 },
);
await agenda.start();
